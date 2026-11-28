/**
 * parse.ts — Rule-based multilingual expense & command parser.
 * Supports English, Tamil, Hindi, Tanglish, and Hinglish.
 */

import { EXPENSE_CATEGORIES, type ExpenseCategory, type GroupMember, type ParsedEntry, type Payer, type ParseResult, type Split } from '../types';
import { computeShares } from '../engine/split';
import { normalise } from './normalise';
import { convertNumberWords } from './numberWords';
import { findMemberInText, resolveAlias, resolveSpeaker } from './aliases';
import lexicon from './lexicon.json';

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesAnyPhrase(text: string, phrases: string[]): boolean {
  return phrases.some((phrase) => {
    const re = new RegExp(`(?<=^|\\s|[,.!?])${esc(phrase)}(?=$|\\s|[,.!?])`, 'i');
    return re.test(text);
  });
}

function defaultResult(raw?: string): ParseResult {
  return {
    intent: 'unknown',
    total_paise: 0,
    description: '',
    category: 'Other',
    payers: [],
    participants: 'all',
    exclusions: [],
    split: { type: 'equal' },
    confidence: 0,
    raw_transcript: raw,
  };
}

export function inferCategory(description: string): ExpenseCategory {
  const lower = description.toLowerCase();
  const categories = lexicon.category_keywords as Record<string, string[]>;
  for (const cat of EXPENSE_CATEGORIES) {
    const keywords = categories[cat] || [];
    for (const kw of keywords) {
      if (new RegExp(`(?<=^|\\s)${esc(kw)}(?=$|\\s)`, 'i').test(lower)) {
        return cat;
      }
    }
  }
  return 'Other';
}

function titleCase(s: string): string {
  const clean = s.trim();
  if (!clean) return '';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function extractNumbers(text: string): Array<{ value: number; start: number; end: number }> {
  const results: Array<{ value: number; start: number; end: number }> = [];
  const re = /\b\d+(?:\.\d+)?\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    results.push({
      value: parseFloat(match[0]),
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return results;
}

function findSpeakerRefs(text: string): Array<{ start: number; end: number }> {
  const results: Array<{ start: number; end: number }> = [];
  for (const word of lexicon.speaker_words as string[]) {
    const re = new RegExp(`(?<=^|[\\s,])${esc(word)}(?=[\\s,]|$)`, 'gi');
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      results.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  results.sort((a, b) => a.start - b.start);
  return results;
}

function extractDescription(
  text: string,
  members: GroupMember[],
): string {
  const firstClause = text.split(',')[0].trim();
  const clauseToInspect = firstClause.length > 0 ? firstClause : text;

  const stopWords = new Set([
    ...(lexicon.speaker_words as string[]),
    ...(lexicon.paid_words as string[]),
    ...(lexicon.split_equal as string[]),
    ...(lexicon.exclude_words as string[]),
    ...(lexicon.ratio_words as string[]),
    ...(lexicon.currency_markers as string[]),
    'aachu', 'hua', 'in', 'between', 'and', 'with', 'for', 'the', 'a', 'an', 'to', 'of', 'ne', 'ko', 'ke', 'on', 'at', 'was', 'is', 'were', 'expenditure', 'expense', 'bill',
  ]);

  const tokens = clauseToInspect
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const descTokens: string[] = [];
  for (const tok of tokens) {
    if (/^\d+(?:\.\d+)?$/.test(tok)) continue;
    if (stopWords.has(tok.toLowerCase())) continue;
    if (resolveSpeaker(tok)) continue;
    if (resolveAlias(tok, members)) continue;
    descTokens.push(tok);
  }

  if (descTokens.length > 0) {
    return descTokens.join(' ');
  }

  const categories = lexicon.category_keywords as Record<string, string[]>;
  for (const keywords of Object.values(categories)) {
    for (const kw of keywords) {
      if (new RegExp(`(?<=^|\\s)${esc(kw)}(?=$|\\s)`, 'i').test(text)) {
        return kw;
      }
    }
  }

  return 'Expense';
}

function detectUnknownNames(
  rawTranscript: string,
  members: GroupMember[],
): string[] {
  const unknown: string[] = [];
  // Look for capitalized words in raw transcript (not at start of sentence unless after "with"/"and"/"for"/"to")
  const tokens = rawTranscript.replace(/[,!?]/g, ' ').split(/\s+/).filter(Boolean);
  const commonNonNames = new Set([
    'i', 'rs', 'inr', 'dinner', 'lunch', 'breakfast', 'cab', 'auto', 'tea', 'coffee',
    'hotel', 'rent', 'petrol', 'uber', 'ola', 'metro', 'bus', 'flight', 'train', 'food',
    'groceries', 'movies', 'movie', 'bill', 'bills', 'goa', 'ooty', 'trip',
  ]);

  for (let i = 0; i < tokens.length; i++) {
    const rawTok = tokens[i].replace(/-(ukku|oda|ku|ai|a)$/i, '');
    if (!/^[A-Z][a-z]{2,}$/.test(rawTok)) continue;
    const lower = rawTok.toLowerCase();
    if (i === 0 && commonNonNames.has(lower)) continue;
    if (commonNonNames.has(lower)) continue;
    if (resolveSpeaker(lower)) continue;
    if (resolveAlias(rawTok, members)) continue;
    // Check if it's a category keyword
    if (inferCategory(lower) !== 'Other') continue;
    if (!unknown.includes(rawTok)) {
      unknown.push(rawTok);
    }
  }
  return unknown;
}

function parsePersonalMultiple(text: string): ParseResult | null {
  const parts = text.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;

  const entries: ParsedEntry[] = [];
  const expenses: Array<{ description: string; total_paise: number; category?: string }> = [];

  for (const part of parts) {
    const nums = extractNumbers(part);
    if (nums.length !== 1) return null;
    const amountPaise = Math.round(nums[0].value * 100);
    const rawDesc = part
      .replace(/\b\d+(?:\.\d+)?\b/g, '')
      .replace(/\b(rs\.?|rupees?|inr)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim() || 'Item';
    const category = inferCategory(rawDesc);
    const desc = titleCase(rawDesc);

    entries.push({
      description: desc,
      category,
      amount_paise: amountPaise,
      payers: [{ member: 'You', amount_paise: amountPaise }],
      participants: ['You'],
      exclusions: [],
      split: { type: 'equal' },
    });
    expenses.push({
      description: rawDesc,
      total_paise: amountPaise,
      category,
    });
  }

  if (entries.length >= 2) {
    const totalPaise = entries.reduce((s, e) => s + e.amount_paise, 0);
    return {
      intent: 'personal_expense',
      total_paise: totalPaise,
      description: entries.map((e) => e.description).join(', '),
      category: entries[0].category,
      payers: [{ member: 'You', amount_paise: totalPaise }],
      participants: ['You'],
      exclusions: [],
      split: { type: 'equal' },
      confidence: 0.9,
      entries,
      expenses,
    };
  }

  return null;
}

function parseGroupCommand(raw: string, norm: string, isPersonal = false): ParseResult | null {
  // "Create a ledger for Goa and add Varun, Manish, Saswath, Rohit"
  const ledgerMatch = raw.match(
    /\bcreate\s+(?:a\s+)?(?:ledger|group)\s+(?:for\s+)?([A-Za-z0-9\s-]+?)\s+(?:and\s+add|with)\s+(.+)$/i,
  );
  if (ledgerMatch) {
    const groupName = ledgerMatch[1].trim();
    const membersRaw = ledgerMatch[2] || '';
    const memberNames = membersRaw
      .split(/,|\band\b/i)
      .map((s) => s.trim())
      .filter((s) => s && !resolveSpeaker(s));
    return {
      ...defaultResult(raw),
      intent: 'create_group',
      group_name: groupName,
      member_names: memberNames,
      confidence: 0.94,
    };
  }

  // "create group Ooty trip with Ravi, Meena and Priya"
  const createMatch = raw.match(
    /\bcreate\s+group\s+(.+?)(?:\s+with\s+(.+))?$/i,
  );
  if (createMatch) {
    const groupName = createMatch[1].trim();
    const membersRaw = createMatch[2] || '';
    const memberNames = membersRaw
      .split(/,|\band\b/i)
      .map((s) => s.trim())
      .filter((s) => s && !resolveSpeaker(s));
    return {
      ...defaultResult(raw),
      intent: 'create_group',
      group_name: groupName,
      member_names: memberNames,
      confidence: 0.92,
    };
  }

  // "Add Varun to contacts" / "Add milkman as vendor"
  const contactMatch = raw.match(
    /\badd\s+([A-Za-z][A-Za-z\s]*?)\s+(?:to\s+contacts|as\s+(?:a\s+)?(vendor|person|contact))$/i,
  );
  if (contactMatch) {
    const roleRaw = (contactMatch[2] || '').toLowerCase();
    return {
      ...defaultResult(raw),
      intent: 'add_contact',
      contact_name: contactMatch[1].trim(),
      contact_role: roleRaw === 'vendor' ? 'vendor' : 'person',
      confidence: 0.92,
    };
  }

  // "Paid milkman 200" / "Settled milkman" (vendor payment in Personal mode or explicit vendor keyword)
  if (isPersonal || /\b(milkman|paal\s*kaaran|newspaper|maid|water\s*can|dhobi|cook|vendor)\b/i.test(norm)) {
    const payVendorMatch = norm.match(
      /^(?:i\s+)?(?:paid|settled|pay|settle)\s+([a-z][a-z\s]*?)(?:\s+(\d+(?:\.\d+)?))?$/i,
    );
    if (payVendorMatch) {
      const vendorName = payVendorMatch[1].trim();
      const amt = payVendorMatch[2] ? Math.round(parseFloat(payVendorMatch[2]) * 100) : undefined;
      return {
        ...defaultResult(raw),
        intent: 'pay_vendor',
        vendor_name: vendorName,
        paid_amount_paise: amt,
        confidence: 0.92,
      };
    }
  }

  // "add Ravi to this group" / "add Ravi"
  const addMatch = raw.match(/\badd\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)(?:\s+to\s+(?:this\s+)?group)?$/i);
  if (addMatch && !/\bexpense\b/i.test(norm)) {
    const name = addMatch[1].trim();
    return {
      ...defaultResult(raw),
      intent: 'add_member',
      member_names: [name],
      confidence: 0.9,
    };
  }

  // "remove Priya" / "remove Priya from this group"
  const removeMatch = raw.match(/\bremove\s+([A-Za-z]+)(?:\s+from\s+(?:this\s+)?group)?$/i);
  if (removeMatch) {
    return {
      ...defaultResult(raw),
      intent: 'remove_member',
      member_names: [removeMatch[1].trim()],
      confidence: 0.9,
    };
  }

  // "switch to Ooty trip"
  const switchMatch = raw.match(/\bswitch\s+to\s+(.+)$/i);
  if (switchMatch) {
    return {
      ...defaultResult(raw),
      intent: 'switch_group',
      group_name: switchMatch[1].trim(),
      confidence: 0.9,
    };
  }

  // "who is in this group"
  if (/\bwho\s+(?:is|are)\s+in\s+(?:this\s+)?group\b/i.test(norm)) {
    return {
      ...defaultResult(raw),
      intent: 'list_members',
      confidence: 0.95,
    };
  }

  return null;
}

export function parse(
  transcript: string,
  members: GroupMember[],
  speaker = 'You',
  isPersonal = false,
): ParseResult {
  const raw = transcript;
  const trimmed = transcript.trim();
  if (!trimmed) return defaultResult(raw);

  const norm = convertNumberWords(normalise(trimmed));

  // 0. Group, contact & vendor management commands
  const groupCmd = parseGroupCommand(trimmed, norm, isPersonal);
  if (groupCmd) return groupCmd;

  // 1. Simple command intents
  const nums = extractNumbers(norm);
  if (nums.length === 0) {
    if (matchesAnyPhrase(norm, lexicon.confirm_words as string[])) {
      return { ...defaultResult(raw), intent: 'confirm', confidence: 0.95 };
    }
    if (matchesAnyPhrase(norm, lexicon.reject_words as string[])) {
      return { ...defaultResult(raw), intent: 'reject', confidence: 0.95 };
    }
    if (matchesAnyPhrase(norm, lexicon.undo_words as string[])) {
      return { ...defaultResult(raw), intent: 'undo', confidence: 0.9 };
    }
    if (matchesAnyPhrase(norm, lexicon.who_to_pay_words as string[])) {
      return { ...defaultResult(raw), intent: 'who_to_pay', confidence: 0.9 };
    }
    if (matchesAnyPhrase(norm, lexicon.show_balance_words as string[])) {
      return { ...defaultResult(raw), intent: 'show_balances', confidence: 0.9 };
    }
  }

  // Explain intent: "why do I owe 450", "explain Karthik"
  if (matchesAnyPhrase(norm, lexicon.explain_words as string[])) {
    const memberRefs = findMemberInText(norm, members);
    const target = memberRefs.length > 0 ? memberRefs[0].member : speaker;
    return {
      ...defaultResult(raw),
      intent: 'explain',
      explain_member: target,
      total_paise: nums.length > 0 ? Math.round(nums[0].value * 100) : 0,
      confidence: 0.85,
    };
  }

  // Mark paid intent: "Karthik paid me", "Priya paid me 700"
  if (matchesAnyPhrase(norm, lexicon.mark_paid_words as string[])) {
    const memberRefs = findMemberInText(norm, members);
    const paidBy = memberRefs.length > 0 ? memberRefs[0].member : undefined;
    return {
      ...defaultResult(raw),
      intent: 'mark_paid',
      paid_by: paidBy,
      paid_to: speaker,
      paid_amount_paise: nums.length > 0 ? Math.round(nums[0].value * 100) : undefined,
      confidence: paidBy ? 0.9 : 0.65,
    };
  }

  // Edit share intent: "make Karthik's share 600"
  if (/\bmake\b/i.test(norm) && /\bshare\b/i.test(norm) && nums.length > 0) {
    const memberRefs = findMemberInText(norm, members);
    const editMember = memberRefs.length > 0
      ? memberRefs[0].member
      : findSpeakerRefs(norm).length > 0
        ? speaker
        : undefined;
    if (editMember) {
      return {
        ...defaultResult(raw),
        intent: 'edit_share',
        edit_member: editMember,
        edit_amount_paise: Math.round(nums[nums.length - 1].value * 100),
        confidence: 0.9,
      };
    }
  }

  // 2. Personal ledger multiple expenses: "Auto 120, tea 20"
  const looksShared = /\b(split|spilted|splitted|between|among|vittutu|chhod ke|baant)\b/i.test(norm);
  if ((isPersonal && !looksShared) || matchesAnyPhrase(norm, lexicon.personal_words as string[])) {
    const multi = parsePersonalMultiple(norm);
    if (multi) {
      multi.raw_transcript = raw;
      return multi;
    }
  }

  // 3. Expense parsing
  if (nums.length === 0) {
    return { ...defaultResult(raw), intent: 'unknown', confidence: 0.2 };
  }

  const isRatio = matchesAnyPhrase(norm, lexicon.ratio_words as string[]);
  if (isRatio) {
    const totalPaise = Math.round(nums[0].value * 100);
    const ratioIdx = norm.search(/\b(ratio|shares|proportion)\b/i);
    const betweenIdx = norm.search(/\bbetween\b/i);

    const ratioNumbers = nums
      .filter((n) => n.start > ratioIdx && (betweenIdx === -1 || n.start < betweenIdx))
      .map((n) => n.value);

    const searchRegionStart = betweenIdx !== -1 ? betweenIdx : ratioIdx;
    const regionText = norm.slice(searchRegionStart);
    const regionMembers = findMemberInText(regionText, members).map((m) => ({
      name: m.member,
      pos: m.start,
    }));
    const regionSpeakers = findSpeakerRefs(regionText).map((s) => ({
      name: speaker,
      pos: s.start,
    }));
    const orderedParticipants = [...regionMembers, ...regionSpeakers]
      .sort((a, b) => a.pos - b.pos)
      .map((x) => x.name);

    const uniqueParticipants: string[] = [];
    for (const p of orderedParticipants) {
      if (!uniqueParticipants.includes(p)) uniqueParticipants.push(p);
    }

    const values: Record<string, number> = {};
    uniqueParticipants.forEach((p, idx) => {
      values[p] = ratioNumbers[idx] ?? 1;
    });

    const split: Split = { type: 'shares', values };
    const description = extractDescription(norm, members);
    const category = inferCategory(description);

    return {
      intent: isPersonal ? 'personal_expense' : 'add_expense',
      total_paise: totalPaise,
      description,
      category,
      payers: [{ member: speaker, amount_paise: totalPaise }],
      participants: uniqueParticipants.length > 0 ? uniqueParticipants : 'all',
      exclusions: [],
      split,
      confidence: 0.88,
      entries: [
        {
          description: titleCase(description),
          category,
          amount_paise: totalPaise,
          payers: [{ member: speaker, amount_paise: totalPaise }],
          participants: uniqueParticipants.length > 0 ? uniqueParticipants : 'all',
          exclusions: [],
          split,
        },
      ],
      raw_transcript: raw,
    };
  }

  // Standard expense parsing
  const totalPaise = Math.round(nums[0].value * 100);
  const description = extractDescription(norm, members);
  const category = inferCategory(description);

  const segments = norm
    .split(/,|\band\s+then\b|\band\b(?=\s+(?:i|me|[a-z]+)\s+(?:takes?|gets?|paid|gave|dont|don't|do\s+not|exclude))/i)
    .map((s) => s.trim())
    .filter(Boolean);
  const payers: Payer[] = [];
  const exclusions: string[] = [];
  const explicitParticipants: string[] = [];
  const fractionOverrides: Record<string, number> = {};

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    const segNums = extractNumbers(seg);
    const segMembers = findMemberInText(seg, members);
    const segSpeakers = findSpeakerRefs(seg);

    // Check fractional/percent share: e.g. "priya takes 3/4th of the share", "priya gets half", "priya takes 75%"
    const fracMatch = seg.match(/\b(\d+)\s*\/\s*(\d+)(?:th|rd|nd|st)?\b/i);
    const pctMatch = seg.match(/\b(\d+(?:\.\d+)?)\s*%/);
    const halfMatch = /\b(?:takes?|gets?)\s+half\b/i.test(seg);
    if ((fracMatch || pctMatch || halfMatch) && (segMembers.length > 0 || segSpeakers.length > 0)) {
      const target = segMembers.length > 0 ? segMembers[0].member : speaker;
      if (fracMatch) {
        const num = parseFloat(fracMatch[1]);
        const den = parseFloat(fracMatch[2]);
        if (den > 0) fractionOverrides[target] = num / den;
      } else if (pctMatch) {
        fractionOverrides[target] = parseFloat(pctMatch[1]) / 100;
      } else if (halfMatch) {
        fractionOverrides[target] = 0.5;
      }
      continue;
    }

    if (matchesAnyPhrase(seg, lexicon.exclude_words as string[])) {
      for (const m of segMembers) {
        if (!exclusions.includes(m.member)) {
          exclusions.push(m.member);
        }
      }
      continue;
    }

    const hasPaidWord = matchesAnyPhrase(seg, lexicon.paid_words as string[]);

    if (segIdx === 0) {
      if (segNums.length === 1 && hasPaidWord && segMembers.length > 0 && segSpeakers.length === 0) {
        payers.push({ member: segMembers[0].member, amount_paise: totalPaise });
      } else if (segNums.length === 1 && (hasPaidWord || segSpeakers.length > 0) && segments.length === 1 && segMembers.length === 0) {
        payers.push({ member: speaker, amount_paise: totalPaise });
      }
      continue;
    }

    // "I paid" without an amount -> speaker paid total
    if (segNums.length === 0 && hasPaidWord && (segSpeakers.length > 0 || segMembers.length > 0)) {
      const payerName = segSpeakers.length > 0 ? speaker : segMembers[0].member;
      if (!payers.some((p) => p.member === payerName)) {
        payers.push({ member: payerName, amount_paise: totalPaise });
      }
      continue;
    }

    if (segNums.length === 1 && (segSpeakers.length > 0 || segMembers.length > 0)) {
      const amountPaise = Math.round(segNums[0].value * 100);
      if (segSpeakers.length > 0 && (segMembers.length === 0 || segSpeakers[0].start < segMembers[0].start)) {
        payers.push({ member: speaker, amount_paise: amountPaise });
      } else if (segMembers.length > 0) {
        payers.push({ member: segMembers[0].member, amount_paise: amountPaise });
      }
      continue;
    }

    if (segNums.length === 0 && (segMembers.length > 0 || segSpeakers.length > 0) && !/\b(?:rest of us|remaining|everyone|equally)\b/i.test(seg)) {
      for (const m of segMembers) {
        if (!explicitParticipants.includes(m.member)) {
          explicitParticipants.push(m.member);
        }
      }
      if (segSpeakers.length > 0 && !explicitParticipants.includes(speaker)) {
        explicitParticipants.push(speaker);
      }
    }
  }

  if (payers.length === 0) {
    payers.push({ member: speaker, amount_paise: totalPaise });
  }

  const participants: string[] | 'all' =
    explicitParticipants.length > 0 ? explicitParticipants : 'all';

  let finalSplit: Split = { type: 'equal' };
  if (Object.keys(fractionOverrides).length > 0) {
    const activeNames = (participants === 'all' ? members.map((m) => m.name) : participants).filter(
      (n) => !exclusions.includes(n),
    );
    const exactValues: Record<string, number> = {};
    let allocated = 0;
    for (const [m, frac] of Object.entries(fractionOverrides)) {
      const amt = Math.round(totalPaise * frac);
      exactValues[m] = amt;
      allocated += amt;
    }
    const remainingMembers = activeNames.filter((n) => !(n in exactValues));
    const remainder = Math.max(0, totalPaise - allocated);
    if (remainingMembers.length > 0) {
      const restShares = computeShares(remainder, remainingMembers, { type: 'equal' });
      Object.assign(exactValues, restShares);
    }
    finalSplit = { type: 'exact', values: exactValues };
  }

  const unknownNames = isPersonal ? [] : detectUnknownNames(raw, members);

  if (isPersonal && !looksShared) {
    return {
      intent: 'personal_expense',
      total_paise: totalPaise,
      description: titleCase(description),
      category,
      payers: [{ member: speaker, amount_paise: totalPaise }],
      participants: [speaker],
      exclusions: [],
      split: { type: 'equal' },
      confidence: 0.85,
      entries: [
        {
          description: titleCase(description),
          category,
          amount_paise: totalPaise,
          payers: [{ member: speaker, amount_paise: totalPaise }],
          participants: [speaker],
          exclusions: [],
          split: { type: 'equal' },
        },
      ],
      expenses: [{ description, total_paise: totalPaise, category }],
      raw_transcript: raw,
    };
  }

  return {
    intent: 'add_expense',
    total_paise: totalPaise,
    description,
    category,
    payers,
    participants,
    exclusions,
    split: finalSplit,
    confidence: payers.length > 0 ? 0.88 : 0.8,
    unknown_names: unknownNames.length > 0 ? unknownNames : undefined,
    entries: [
      {
        description: titleCase(description),
        category,
        amount_paise: totalPaise,
        payers,
        participants,
        exclusions,
        split: finalSplit,
      },
    ],
    raw_transcript: raw,
  };
}
