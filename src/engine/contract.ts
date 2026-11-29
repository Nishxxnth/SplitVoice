/**
 * contract.ts — Deterministic Output Contract pipeline:
 *   Mentions -> resolveContacts() -> calculate() -> validate() -> ExpenseRecord
 */

import type {
  ExpenseCategory,
  ExpenseRecord,
  Language,
  Mention,
  ParseResult,
  Resolution,
  SplitRule,
} from '../types';
import { formatPaise, largestRemainder } from './money';
import { resolveSpeaker } from '../parser/aliases';

const SCRIPT_NAME_MAP: Record<string, string> = {
  'அருண்': 'arun',
  'கார்த்திக்': 'karthik',
  'பிரியா': 'priya',
  'ரவி': 'ravi',
  'மீனா': 'meena',
  'ரோஹித்': 'rohit',
  'வருண்': 'varun',
  'மனிஷ்': 'manish',
  'कार्तिक': 'karthik',
  'अरुण': 'arun',
  'प्रिया': 'priya',
  'रवि': 'ravi',
  'मीना': 'meena',
  'रोहित': 'rohit',
};

const GROUP_WORDS = new Set([
  'everyone', 'all', 'everybody', 'us', 'rest', 'rest of us', 'remaining',
  'எல்லாம்', 'மீதி', 'बाकी', 'सब',
]);

function phonetic(s: string): string {
  return s
    .toLowerCase()
    .replace(/-(ukku|oda|ku|ai|a)$/i, '')
    .replace(/([bcdfgjklmnpqrstvwxyz])h/g, '$1')
    .replace(/(.)\1+/g, '$1');
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (__, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

export interface ResolvableMember {
  id?: string;
  name: string;
  aliases: string[];
}

/**
 * Resolve spoken Mentions against the active group's members in strict order:
 * 1. First-person speaker words
 * 2. Exact name or alias (case- and script-insensitive)
 * 3. Fuzzy / phonetic match (returns `ambiguous` if multiple close candidates)
 * 4. Group words (`everyone`, `rest of us`, etc.) -> `not_person`
 * 5. Otherwise -> `unknown`
 */
export function resolveContacts(
  mentions: Mention[],
  members: ResolvableMember[],
  speaker = 'You',
): Resolution[] {
  return mentions.map((m) => {
    const raw = m.spoken.trim();
    const cleaned = raw.replace(/-(ukku|oda|ku|ai|a)$/i, '').trim();
    const lower = cleaned.toLowerCase();
    const mappedScript = SCRIPT_NAME_MAP[cleaned] || lower;

    // 1. First-person speaker words
    if (resolveSpeaker(lower) || lower === 'you') {
      const speakerMember = members.find((mem) => mem.name.toLowerCase() === speaker.toLowerCase());
      return {
        spoken: m.spoken,
        contactId: speakerMember?.id || speaker,
        contactName: speakerMember?.name || speaker,
        status: 'matched',
        candidates: [speakerMember?.name || speaker],
        confidence: 1,
      };
    }

    // 2. Group words
    if (m.role === 'all' || m.role === 'rest' || GROUP_WORDS.has(lower)) {
      return {
        spoken: m.spoken,
        contactId: null,
        contactName: null,
        status: 'not_person',
        candidates: [],
        confidence: 1,
      };
    }

    // 3. Exact name or alias (case- & script-insensitive)
    for (const mem of members) {
      if (mem.name.toLowerCase() === mappedScript) {
        return {
          spoken: m.spoken,
          contactId: mem.id || mem.name,
          contactName: mem.name,
          status: 'matched',
          candidates: [mem.name],
          confidence: 1,
        };
      }
      if (mem.aliases.some((a) => a.toLowerCase() === mappedScript)) {
        return {
          spoken: m.spoken,
          contactId: mem.id || mem.name,
          contactName: mem.name,
          status: 'matched',
          candidates: [mem.name],
          confidence: 0.98,
        };
      }
    }

    // 4. Fuzzy / phonetic match
    const pIn = phonetic(mappedScript);
    const closeCandidates: string[] = [];
    if (pIn.length >= 3) {
      for (const mem of members) {
        const forms = [mem.name, ...mem.aliases];
        const matched = forms.some((f) => {
          const pForm = phonetic(f);
          if (pIn === pForm) return true;
          if (pIn.length >= 4 && (pForm.startsWith(pIn) || pIn.startsWith(pForm))) return true;
          if (pIn.length >= 4 && pForm.length >= 4 && levenshtein(pIn, pForm) <= 2) return true;
          return false;
        });
        if (matched && !closeCandidates.includes(mem.name)) {
          closeCandidates.push(mem.name);
        }
      }
    }

    if (closeCandidates.length === 1) {
      const target = members.find((mem) => mem.name === closeCandidates[0])!;
      return {
        spoken: m.spoken,
        contactId: target.id || target.name,
        contactName: target.name,
        status: 'matched',
        candidates: closeCandidates,
        confidence: 0.85,
      };
    }

    if (closeCandidates.length > 1) {
      return {
        spoken: m.spoken,
        contactId: null,
        contactName: null,
        status: 'ambiguous',
        candidates: closeCandidates,
        confidence: 0.5,
      };
    }

    // 5. Unknown
    return {
      spoken: m.spoken,
      contactId: null,
      contactName: null,
      status: 'unknown',
      candidates: [],
      confidence: 0,
    };
  });
}

export interface CalculateInput {
  description: string;
  category: ExpenseCategory;
  total_rupees: number;
  mentions: Mention[];
  resolutions: Resolution[];
  split_rules?: SplitRule[];
  source: 'llm' | 'rules' | 'receipt' | 'manual';
  language: Language | string;
}

/**
 * Deterministic integer-paise calculation producing an ExpenseRecord.
 * Default rule: payers are participants unless explicitly excluded.
 */
export function calculate(
  input: CalculateInput,
  groupMembers: string[],
  speaker = 'You',
): ExpenseRecord {
  const totalPaise = Math.round(input.total_rupees * 100);
  const needsClarification: string[] = [];

  const paidMap: Record<string, number> = {};
  const excludedSet = new Set<string>();
  const explicitParticipants = new Set<string>();
  const hasRestOrAll = input.mentions.some((m) => m.role === 'rest' || m.role === 'all');

  const rules: SplitRule[] = input.split_rules ? [...input.split_rules] : [];

  input.mentions.forEach((m, idx) => {
    const res = input.resolutions[idx];
    if (!res) return;

    if (res.status === 'ambiguous') {
      needsClarification.push(`Did you mean ${res.candidates.join(' or ')} for "${m.spoken}"?`);
      return;
    }
    if (res.status === 'unknown') {
      needsClarification.push(`I don't know "${m.spoken}". Add to this group?`);
      return;
    }
    if (res.status === 'not_person' || !res.contactName) {
      return;
    }

    const name = res.contactName;
    if (m.role === 'payer') {
      const amt = m.amount_rupees !== undefined ? Math.round(m.amount_rupees * 100) : totalPaise;
      paidMap[name] = (paidMap[name] ?? 0) + amt;
    } else if (m.role === 'excluded') {
      excludedSet.add(name);
    } else if (m.role === 'participant') {
      explicitParticipants.add(name);
    } else if (m.role === 'share_holder') {
      explicitParticipants.add(name);
      if (m.fraction !== undefined && !rules.some((r) => r.type === 'fraction' && r.member === name)) {
        rules.push({ type: 'fraction', member: name, value: m.fraction });
      } else if (m.percent !== undefined && !rules.some((r) => r.type === 'percent' && r.member === name)) {
        rules.push({ type: 'percent', member: name, value: m.percent });
      } else if (m.amount_rupees !== undefined && !rules.some((r) => r.type === 'exact' && r.member === name)) {
        rules.push({ type: 'exact', member: name, value: m.amount_rupees });
      } else if (m.shares !== undefined && !rules.some((r) => r.type === 'shares' && r.member === name)) {
        rules.push({ type: 'shares', member: name, value: m.shares });
      }
    }
  });

  if (Object.keys(paidMap).length === 0) {
    paidMap[speaker] = totalPaise;
  }

  // Determine active participants
  const baseParticipants =
    explicitParticipants.size > 0 && !hasRestOrAll
      ? Array.from(explicitParticipants)
      : [...groupMembers];

  // Default rule: payer is a participant unless explicitly excluded.
  // If "rest" was used or an explicit subset omitted a payer, include payer AND flag clarification if ambiguous.
  for (const payerName of Object.keys(paidMap)) {
    if (!excludedSet.has(payerName)) {
      if (hasRestOrAll && explicitParticipants.size === 0 && Object.keys(paidMap).every((p) => p !== speaker)) {
        needsClarification.push(`Is ${payerName} also sharing?`);
      } else if (explicitParticipants.size > 0 && !baseParticipants.includes(payerName)) {
        needsClarification.push(`Is ${payerName} also sharing?`);
        baseParticipants.push(payerName);
      }
    }
  }

  const active = baseParticipants.filter((m) => !excludedSet.has(m));
  const shareMap: Record<string, number> = {};
  for (const m of groupMembers) shareMap[m] = 0;

  let allocated = 0;

  // 1. Exact
  for (const r of rules) {
    if (r.type === 'exact' && r.member && r.value !== undefined && active.includes(r.member)) {
      const amt = Math.round(r.value * 100);
      shareMap[r.member] = (shareMap[r.member] ?? 0) + amt;
      allocated += amt;
    }
  }

  // 2. Fractions & percents
  for (const r of rules) {
    if (r.type === 'fraction' && r.member && r.value !== undefined && active.includes(r.member)) {
      const amt = Math.round(totalPaise * r.value);
      shareMap[r.member] = (shareMap[r.member] ?? 0) + amt;
      allocated += amt;
    } else if (r.type === 'percent' && r.member && r.value !== undefined && active.includes(r.member)) {
      const amt = Math.round((totalPaise * r.value) / 100);
      shareMap[r.member] = (shareMap[r.member] ?? 0) + amt;
      allocated += amt;
    }
  }

  if (allocated > totalPaise) {
    needsClarification.push(
      `Split rules allocate ${formatPaise(allocated)} which exceeds total ${formatPaise(totalPaise)}.`,
    );
  } else {
    const shareRules = rules.filter((r) => r.type === 'shares' && r.member && r.value !== undefined);
    const remaining = totalPaise - allocated;

    if (shareRules.length > 0 && remaining > 0) {
      const shareMembers = shareRules.map((r) => r.member!).filter((m) => active.includes(m));
      const weights = shareMembers.map((m) => shareRules.find((sr) => sr.member === m)?.value ?? 1);
      if (shareMembers.length > 0) {
        const dist = largestRemainder(remaining, weights);
        shareMembers.forEach((m, i) => {
          shareMap[m] = (shareMap[m] ?? 0) + dist[i];
        });
        allocated += remaining;
      }
    }

    const leftover = totalPaise - allocated;
    if (leftover > 0 && active.length > 0) {
      const ruleAssigned = new Set(
        rules.filter((r) => r.type !== 'equal_rest' && r.member).map((r) => r.member!),
      );
      const restMembers = active.filter((m) => !ruleAssigned.has(m));
      const recipients = restMembers.length > 0 ? restMembers : active;
      const dist = largestRemainder(leftover, recipients.map(() => 1));
      recipients.forEach((m, i) => {
        shareMap[m] = (shareMap[m] ?? 0) + dist[i];
      });
    }
  }

  const paidArr = Object.entries(paidMap).map(([contact, paise]) => ({ contact, paise }));
  const sharesArr = Object.entries(shareMap)
    .filter(([, paise]) => paise > 0)
    .map(([contact, paise]) => ({ contact, paise }));

  const net: Record<string, number> = {};
  for (const m of groupMembers) {
    net[m] = (paidMap[m] ?? 0) - (shareMap[m] ?? 0);
  }

  return {
    description: input.description,
    category: input.category,
    total_paise: totalPaise,
    paid: paidArr,
    shares: sharesArr,
    excluded: Array.from(excludedSet),
    split_rules: rules,
    net,
    source: input.source,
    language: input.language,
    status: needsClarification.length > 0 ? 'draft' : 'confirmed',
    needs_clarification: needsClarification,
  };
}

/**
 * Validate an ExpenseRecord against deterministic accounting invariants.
 * Failures keep status='draft' and append plain-language questions to needs_clarification.
 */
export function validate(record: ExpenseRecord, groupMembers: string[]): ExpenseRecord {
  const issues = [...record.needs_clarification];

  const paidSum = record.paid.reduce((s, p) => s + p.paise, 0);
  if (paidSum !== record.total_paise) {
    issues.push(
      `Payments add to ${formatPaise(paidSum)} but total is ${formatPaise(record.total_paise)}. Which is right?`,
    );
  }

  const sharesSum = record.shares.reduce((s, sh) => s + sh.paise, 0);
  if (sharesSum !== record.total_paise) {
    issues.push(
      `Shares add to ${formatPaise(sharesSum)} instead of ${formatPaise(record.total_paise)}. Please adjust.`,
    );
  }

  const memberSet = new Set(groupMembers);
  const allReferenced = [
    ...record.paid.map((p) => p.contact),
    ...record.shares.map((s) => s.contact),
    ...record.excluded,
  ];
  for (const c of allReferenced) {
    if (!memberSet.has(c)) {
      issues.push(`"${c}" is not in this group. Add them or pick another member?`);
    }
  }

  for (const ex of record.excluded) {
    const foundShare = record.shares.find((s) => s.contact === ex);
    if (foundShare && foundShare.paise !== 0) {
      issues.push(`Excluded member ${ex} has a share of ${formatPaise(foundShare.paise)}.`);
    }
  }

  const netSum = Object.values(record.net).reduce((a, b) => a + b, 0);
  if (netSum !== 0) {
    issues.push(`Net balances sum to ${formatPaise(netSum)} instead of ₹0.00.`);
  }

  const uniqueIssues = Array.from(new Set(issues));
  return {
    ...record,
    status: uniqueIssues.length > 0 ? 'draft' : 'confirmed',
    needs_clarification: uniqueIssues,
  };
}

/** Convert a ParseResult into Mentions for the deterministic contract pipeline. */
export function mentionsFromParseResult(parsed: ParseResult): Mention[] {
  const mentions: Mention[] = [];

  for (const p of parsed.payers) {
    mentions.push({
      spoken: p.member,
      role: 'payer',
      amount_rupees: p.amount_paise / 100,
    });
  }

  for (const ex of parsed.exclusions) {
    mentions.push({ spoken: ex, role: 'excluded' });
  }

  if (parsed.participants === 'all') {
    mentions.push({ spoken: 'everyone', role: 'all' });
  } else {
    for (const part of parsed.participants) {
      mentions.push({ spoken: part, role: 'participant' });
    }
  }

  if (parsed.split.values) {
    for (const [m, val] of Object.entries(parsed.split.values)) {
      if (parsed.split.type === 'exact') {
        mentions.push({ spoken: m, role: 'share_holder', amount_rupees: val / 100 });
      } else if (parsed.split.type === 'percent') {
        mentions.push({ spoken: m, role: 'share_holder', percent: val });
      } else if (parsed.split.type === 'shares') {
        mentions.push({ spoken: m, role: 'share_holder', shares: val });
      }
    }
  }

  return mentions;
}
