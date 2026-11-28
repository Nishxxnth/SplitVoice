/**
 * dialogue.ts — Dialogue helpers, two-stage LLM SplitProgram parser with deterministic resolution
 * & ambiguity checks, i18n read-back builder, and rule-based fallback.
 */

import { z } from 'zod';
import {
  EXPENSE_CATEGORIES,
  type GroupMember,
  type Language,
  type ParsedEntry,
  type ParseResult,
  type Split,
} from '../types';
import { formatPaise } from '../engine/money';
import { resolveSplitProgram, type ClarificationQuestion } from '../engine/splitProgram';
import { normalise } from '../parser/normalise';
import { convertNumberWords } from '../parser/numberWords';
import { parse as ruleParse } from '../parser/parse';
import { formatAmountForSpeech, resolveLocale, t } from './i18n';

const splitRuleSchema = z.object({
  type: z.enum(['fraction', 'percent', 'exact', 'shares', 'equal_rest']),
  member: z.string().optional(),
  members: z.array(z.string()).optional(),
  value: z.number().optional(),
});

const llmEntrySchema = z.object({
  description: z.string().min(1),
  category: z.enum(EXPENSE_CATEGORIES).default('Other'),
  total_rupees: z.number().nonnegative(),
  payers: z.array(
    z.object({
      member: z.string(),
      amount_rupees: z.union([z.number().nonnegative(), z.literal('all')]),
    }),
  ).default([]),
  participants: z.array(z.string()).default([]),
  exclusions: z.array(z.string()).default([]),
  split_rules: z.array(splitRuleSchema).default([]),
  ambiguities: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1).default(0.9),
});

const llmResponseSchema = z.object({
  intent: z.enum([
    'add_expense', 'personal_expense', 'undo', 'edit_share', 'explain',
    'who_to_pay', 'show_balances', 'mark_paid', 'confirm', 'reject',
    'create_group', 'add_member', 'remove_member', 'switch_group', 'list_members', 'add_contact', 'pay_vendor', 'unknown',
  ]),
  entries: z.array(llmEntrySchema).default([]),
  confidence: z.number().min(0).max(1),
  ambiguities: z.array(z.string()).default([]),
  cleaned_transcript: z.string().optional(),
  english_restatement: z.string().optional(),
  group_name: z.string().optional(),
  member_names: z.array(z.string()).optional(),
  contact_name: z.string().optional(),
  contact_role: z.enum(['person', 'vendor']).optional(),
  vendor_name: z.string().optional(),
});

export interface ParseWithLLMResult {
  result: ParseResult;
  source: 'rules' | 'llm';
  clarifications: ClarificationQuestion[];
  llmNotice?: string;
}

export async function parseUtterance(
  transcript: string,
  members: GroupMember[],
  language: Language,
  isPersonal: boolean,
  useOptionalLLM = false,
  speaker = 'You',
): Promise<ParseWithLLMResult> {
  const preprocessed = convertNumberWords(normalise(transcript));
  const allMemberNames = members.map((m) => m.name);

  if (useOptionalLLM) {
    try {
      const resp = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: preprocessed,
          raw_transcript: transcript,
          language,
          ledger: isPersonal ? 'personal' : 'group',
          members: members.map((m) => ({ name: m.name, aliases: m.aliases })),
          today: new Date().toISOString().slice(0, 10),
        }),
      });

      if (resp.status === 501) {
        const fallback = ruleParse(transcript, members, speaker, isPersonal);
        return {
          result: fallback,
          source: 'rules',
          clarifications: [],
          llmNotice: 'LLM key not set — using basic parser.',
        };
      }

      if (resp.ok) {
        const json = await resp.json();
        const validated = llmResponseSchema.safeParse(json);
        if (validated.success) {
          const data = validated.data;
          const entries: ParsedEntry[] = [];
          const ambiguities = [...data.ambiguities];
          const clarifications: ClarificationQuestion[] = [];

          for (const e of data.entries) {
            const resolved = resolveSplitProgram(e, allMemberNames, speaker, language);
            clarifications.push(...resolved.clarifications);
            if (!resolved.ok && resolved.error) {
              ambiguities.push(resolved.error);
            }

            const split: Split =
              e.split_rules.some((r) => r.type === 'fraction' || r.type === 'percent' || r.type === 'exact')
                ? { type: 'exact', values: resolved.shares }
                : e.split_rules.some((r) => r.type === 'shares')
                  ? {
                      type: 'shares',
                      values: Object.fromEntries(
                        e.split_rules.filter((r) => r.type === 'shares' && r.member).map((r) => [r.member!, r.value ?? 1]),
                      ),
                    }
                  : { type: 'equal' };

            entries.push({
              description: e.description,
              category: e.category,
              amount_paise: resolved.total_paise,
              payers: resolved.payers,
              participants: resolved.participants.length > 0 ? resolved.participants : 'all',
              exclusions: e.exclusions,
              split,
              split_rules: e.split_rules,
              interpretation: resolved.interpretation,
              ambiguities: e.ambiguities,
            });
          }

          const first = entries[0];
          const totalPaise = entries.reduce((sum, e) => sum + e.amount_paise, 0);

          const result: ParseResult = {
            intent: data.intent,
            total_paise: totalPaise,
            description: first?.description || '',
            category: first?.category || 'Other',
            payers: first?.payers || [],
            participants: first?.participants || 'all',
            exclusions: first?.exclusions || [],
            split: first?.split || { type: 'equal' },
            confidence: data.confidence,
            entries,
            ambiguities,
            interpretation: first?.interpretation,
            cleaned_transcript: data.cleaned_transcript,
            english_restatement: data.english_restatement,
            group_name: data.group_name,
            member_names: data.member_names,
            contact_name: data.contact_name,
            contact_role: data.contact_role,
            vendor_name: data.vendor_name,
            expenses: entries.map((e) => ({
              description: e.description,
              total_paise: e.amount_paise,
              category: e.category,
            })),
            raw_transcript: transcript,
          };
          return { result, source: 'llm', clarifications };
        }
      }
    } catch {
      // Fall back to rule-based parser on failure or timeout
    }
  }

  return {
    result: ruleParse(transcript, members, speaker, isPersonal),
    source: 'rules',
    clarifications: [],
    llmNotice: useOptionalLLM ? 'LLM unavailable — fell back to basic parser.' : undefined,
  };
}

export function validatePayersTotal(parsed: ParseResult): { valid: boolean; message?: string } {
  if (parsed.intent !== 'add_expense' || parsed.payers.length === 0) {
    return { valid: true };
  }
  const payerSum = parsed.payers.reduce((s, p) => s + p.amount_paise, 0);
  if (payerSum !== parsed.total_paise) {
    return {
      valid: false,
      message: `Payments add to ${formatPaise(payerSum)} but the total is ${formatPaise(parsed.total_paise)}. Which is right?`,
    };
  }
  return { valid: true };
}

export function buildReadBack(
  parsed: ParseResult,
  members: GroupMember[],
  assumedSpeakerPaid: boolean,
  lang: Language = 'en-IN',
): string {
  const locale = resolveLocale(lang);

  if (parsed.intent === 'personal_expense') {
    const entries =
      parsed.entries && parsed.entries.length > 0
        ? parsed.entries
        : [{ description: parsed.description, amount_paise: parsed.total_paise, category: parsed.category || 'Other' }];

    const itemsText = entries
      .map((e) => `${e.description} (${e.category}) ${formatAmountForSpeech(e.amount_paise, locale)}`)
      .join(', ');
    const totalText = formatAmountForSpeech(parsed.total_paise, locale);
    return t(lang, 'readback_personal')(itemsText, totalText);
  }

  const payerValidation = validatePayersTotal(parsed);
  if (!payerValidation.valid && payerValidation.message) {
    return payerValidation.message;
  }

  if (parsed.interpretation) {
    const askRight = locale === 'ta' ? 'சரியா?' : locale === 'hi' ? 'क्या यह सही है?' : 'Is this right?';
    return `${parsed.description}: ${parsed.interpretation}. ${askRight}`;
  }

  const payerDesc = assumedSpeakerPaid
    ? 'assuming you paid'
    : parsed.payers.map((p) => `${p.member} paid ${formatAmountForSpeech(p.amount_paise, locale)}`).join(' and ');

  const allNames = members.map((m) => m.name);
  const participantList =
    parsed.participants === 'all'
      ? allNames.filter((n) => !parsed.exclusions.includes(n))
      : parsed.participants.filter((n) => !parsed.exclusions.includes(n));

  const exclText =
    parsed.exclusions.length > 0 ? ` excluding ${parsed.exclusions.join(', ')}` : '';

  const splitDesc =
    parsed.split.type === 'shares'
      ? `in ratio ${Object.entries(parsed.split.values || {}).map(([k, v]) => `${k} ${v}`).join(', ')}`
      : `${parsed.split.type} split among ${participantList.join(', ')}${exclText}`;

  const amtText = formatAmountForSpeech(parsed.total_paise, locale);
  return t(lang, 'readback_expense')(parsed.description, amtText, payerDesc, splitDesc);
}
