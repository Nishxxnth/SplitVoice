/**
 * splitProgram.ts — Deterministic integer-paise resolver & ambiguity checker for SplitProgram.
 *
 * Default rule: A payer is ALWAYS treated as a participant unless explicitly listed in `exclusions`.
 * Order of resolution: exact -> fraction & percent -> shares / equal_rest.
 */

import type { Language, Payer, SplitProgramEntry } from '../types';
import { formatPaise, largestRemainder } from './money';
import { formatAmountForSpeech, resolveLocale } from '../voice/i18n';

export interface ClarificationQuestion {
  type: 'include_payer' | 'unknown_name' | 'empty_participants' | 'allocation' | 'low_confidence' | 'model_ambiguity';
  member?: string;
  question: string;
}

export interface ResolvedSplitProgram {
  ok: boolean;
  error?: string;
  total_paise: number;
  payers: Payer[];
  participants: string[];
  shares: Record<string, number>;
  interpretation: string;
  clarifications: ClarificationQuestion[];
}

export function formatInterpretation(
  totalPaise: number,
  shares: Record<string, number>,
  exclusions: string[],
  lang: Language = 'en-IN',
): string {
  const locale = resolveLocale(lang);
  const shareParts = Object.entries(shares).map(
    ([member, amt]) => `${member}: ${formatAmountForSpeech(amt, locale)}`,
  );

  if (locale === 'ta') {
    const excl = exclusions.length > 0 ? `; ${exclusions.join(', ')} விலக்கப்பட்டது` : '';
    return `மொத்தம் ${formatAmountForSpeech(totalPaise, 'ta')} — ${shareParts.join(', ')}${excl}`;
  }
  if (locale === 'hi') {
    const excl = exclusions.length > 0 ? `; ${exclusions.join(', ')} शामिल नहीं` : '';
    return `कुल ${formatAmountForSpeech(totalPaise, 'hi')} — ${shareParts.join(', ')}${excl}`;
  }
  const excl = exclusions.length > 0 ? `; ${exclusions.join(', ')} excluded` : '';
  return `Total ${formatAmountForSpeech(totalPaise, 'en')} — ${shareParts.join(', ')}${excl}`;
}

export function resolveSplitProgram(
  entry: SplitProgramEntry,
  allMemberNames: string[],
  defaultSpeaker = 'You',
  lang: Language = 'en-IN',
): ResolvedSplitProgram {
  const totalPaise = Math.round(entry.total_rupees * 100);
  const clarifications: ClarificationQuestion[] = [];

  // 1. Resolve payers
  const payers: Payer[] =
    entry.payers.length > 0
      ? entry.payers.map((p) => ({
          member: p.member,
          amount_paise:
            p.amount_rupees === 'all'
              ? totalPaise
              : Math.round(p.amount_rupees * 100),
        }))
      : [{ member: defaultSpeaker, amount_paise: totalPaise }];

  // Check for unknown names in payers, participants, or exclusions
  const mentionedNames = new Set<string>([
    ...payers.map((p) => p.member),
    ...entry.participants,
    ...entry.exclusions,
  ]);
  for (const name of mentionedNames) {
    if (name && !allMemberNames.includes(name)) {
      clarifications.push({
        type: 'unknown_name',
        member: name,
        question: `I don't know ${name}. Add to this group?`,
      });
    }
  }

  const payerSum = payers.reduce((s, p) => s + p.amount_paise, 0);
  if (payerSum !== totalPaise) {
    const msg = `Payments add to ${formatPaise(payerSum)} but the total is ${formatPaise(totalPaise)}. Which is right?`;
    clarifications.push({ type: 'allocation', question: msg });
    return {
      ok: false,
      error: msg,
      total_paise: totalPaise,
      payers,
      participants: [],
      shares: {},
      interpretation: '',
      clarifications,
    };
  }

  // 2. Active participants & Default Rule (payer is a participant unless explicitly excluded)
  const explicitSubset = entry.participants.length > 0;
  const baseParticipants = explicitSubset ? [...entry.participants] : [...allMemberNames];

  for (const p of payers) {
    if (!entry.exclusions.includes(p.member) && !baseParticipants.includes(p.member)) {
      if (explicitSubset) {
        // Explicit subset omitted the payer -> ask clarifying question, while defaulting payer into participants
        clarifications.push({
          type: 'include_payer',
          member: p.member,
          question: `Is ${p.member} also sharing?`,
        });
      }
      baseParticipants.push(p.member);
    }
  }

  const active = baseParticipants.filter((m) => !entry.exclusions.includes(m));

  if (active.length === 0) {
    const msg = 'No participants left after exclusions. Who is sharing this expense?';
    clarifications.push({ type: 'empty_participants', question: msg });
    return {
      ok: false,
      error: msg,
      total_paise: totalPaise,
      payers,
      participants: [],
      shares: {},
      interpretation: '',
      clarifications,
    };
  }

  if (entry.confidence < 0.7) {
    clarifications.push({
      type: 'low_confidence',
      question: 'I am not fully sure I understood that correctly. Could you verify the shares?',
    });
  }

  for (const amb of entry.ambiguities || []) {
    clarifications.push({ type: 'model_ambiguity', question: amb });
  }

  const shares: Record<string, number> = {};
  let allocated = 0;

  // 3. Exact amounts
  for (const rule of entry.split_rules) {
    if (rule.type === 'exact' && rule.member && rule.value !== undefined) {
      if (!active.includes(rule.member)) continue;
      const amt = Math.round(rule.value * 100);
      shares[rule.member] = (shares[rule.member] ?? 0) + amt;
      allocated += amt;
    }
  }

  // 4. Fractions & percents (of the total)
  for (const rule of entry.split_rules) {
    if (rule.type === 'fraction' && rule.member && rule.value !== undefined) {
      if (!active.includes(rule.member)) continue;
      const amt = Math.round(totalPaise * rule.value);
      shares[rule.member] = (shares[rule.member] ?? 0) + amt;
      allocated += amt;
    } else if (rule.type === 'percent' && rule.member && rule.value !== undefined) {
      if (!active.includes(rule.member)) continue;
      const amt = Math.round((totalPaise * rule.value) / 100);
      shares[rule.member] = (shares[rule.member] ?? 0) + amt;
      allocated += amt;
    }
  }

  if (allocated > totalPaise) {
    const msg = `Split rules allocate ${formatPaise(allocated)}, which exceeds total ${formatPaise(totalPaise)}. Please clarify.`;
    clarifications.push({ type: 'allocation', question: msg });
    return {
      ok: false,
      error: msg,
      total_paise: totalPaise,
      payers,
      participants: active,
      shares: {},
      interpretation: '',
      clarifications,
    };
  }

  // 5. Shares / weights
  const shareRules = entry.split_rules.filter((r) => r.type === 'shares' && r.member && r.value !== undefined);
  const remainingPaise = totalPaise - allocated;

  if (shareRules.length > 0 && remainingPaise > 0) {
    const shareMembers = shareRules.map((r) => r.member!).filter((m) => active.includes(m));
    const weights = shareMembers.map((m) => {
      const r = shareRules.find((sr) => sr.member === m);
      return r?.value ?? 1;
    });
    const dist = largestRemainder(remainingPaise, weights);
    shareMembers.forEach((m, i) => {
      shares[m] = (shares[m] ?? 0) + dist[i];
    });
    allocated += remainingPaise;
  }

  // 6. equal_rest among remaining included members
  const leftoverPaise = totalPaise - allocated;
  if (leftoverPaise > 0) {
    const remainingMembers = active.filter((m) => !(m in shares));
    const recipients = remainingMembers.length > 0 ? remainingMembers : active;
    const dist = largestRemainder(leftoverPaise, recipients.map(() => 1));
    recipients.forEach((m, i) => {
      shares[m] = (shares[m] ?? 0) + dist[i];
    });
    allocated += leftoverPaise;
  }

  if (allocated < totalPaise) {
    const msg = `Rules only allocated ${formatPaise(allocated)} out of ${formatPaise(totalPaise)}.`;
    clarifications.push({ type: 'allocation', question: msg });
  }

  const interpretation = formatInterpretation(totalPaise, shares, entry.exclusions, lang);

  return {
    ok: true,
    total_paise: totalPaise,
    payers,
    participants: active,
    shares,
    interpretation,
    clarifications,
  };
}
