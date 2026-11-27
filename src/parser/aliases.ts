/**
 * aliases.ts – Member name resolution with fuzzy/phonetic matching.
 */

import type { GroupMember } from '../types';
import lexicon from './lexicon.json';

// ── Phonetic normalisation ────────────────────────────────────

/**
 * Simplify a name for fuzzy comparison:
 *  - lowercase
 *  - remove 'h' after consonants  ("karthik" → "kartik")
 *  - collapse doubled letters      ("aacchhii" → "aci")
 *  - strip trailing vowels for prefix matching
 */
function phonetic(s: string): string {
  let out = s.toLowerCase();
  // remove 'h' after a consonant (not at start, not after a vowel)
  out = out.replace(/([bcdfgjklmnpqrstvwxyz])h/g, '$1');
  // collapse doubled letters
  out = out.replace(/(.)\1+/g, '$1');
  return out;
}

// ── Tamil case-suffix stripping ───────────────────────────────

const TAMIL_SUFFIXES = /-(ukku|oda|ku|ai|a)$/i;

function stripTamilSuffix(word: string): string {
  return word.replace(TAMIL_SUFFIXES, '');
}

// ── Public API ────────────────────────────────────────────────

/**
 * Resolve a single word/phrase to a canonical group member name.
 *
 * Match priority:
 *  1. Exact name  (case-insensitive)
 *  2. Exact alias (case-insensitive)
 *  3. Fuzzy / phonetic match (normalized prefix ≥ 3 chars)
 */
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

export function resolveAlias(
  word: string,
  members: GroupMember[],
): string | null {
  const cleaned = stripTamilSuffix(word.trim());
  const lower = cleaned.toLowerCase();

  // 1. Exact name
  for (const m of members) {
    if (m.name.toLowerCase() === lower) return m.name;
  }

  // 2. Exact alias
  for (const m of members) {
    for (const a of m.aliases) {
      if (a.toLowerCase() === lower) return m.name;
    }
  }

  // 3. Fuzzy / phonetic
  const pInput = phonetic(cleaned);
  if (pInput.length < 3) return null;

  for (const m of members) {
    const candidates = [m.name, ...m.aliases];
    for (const c of candidates) {
      const pCand = phonetic(c);
      if (pInput === pCand) return m.name;
      if (pInput.length >= 4 && pCand.startsWith(pInput)) return m.name;
      if (pCand.length >= 4 && pInput.startsWith(pCand)) return m.name;
      if (pInput.length >= 5 && pCand.length >= 5 && levenshtein(pInput, pCand) <= 2) {
        return m.name;
      }
    }
  }

  return null;
}

/**
 * Check whether a word is a first-person speaker reference
 * ("I", "me", "naan", "maine", etc.).
 */
export function resolveSpeaker(word: string): boolean {
  const lower = word.toLowerCase().trim();
  return (lexicon.speaker_words as string[]).includes(lower);
}

/**
 * Scan `text` and return every member-name reference found,
 * together with its character span [start, end).
 *
 * Matches the longest alias first so "Karthik" beats "Karthi".
 */
export function findMemberInText(
  text: string,
  members: GroupMember[],
): Array<{ member: string; start: number; end: number }> {
  const results: Array<{ member: string; start: number; end: number }> = [];

  // Build a list of (pattern, canonicalName) sorted longest-first
  type Needle = { pattern: string; name: string };
  const needles: Needle[] = [];

  for (const m of members) {
    const allForms = [m.name, ...m.aliases];
    for (const form of allForms) {
      needles.push({ pattern: form.toLowerCase(), name: m.name });
    }
  }
  // Sort longest first to prefer longer matches
  needles.sort((a, b) => b.pattern.length - a.pattern.length);

  const lower = text.toLowerCase();
  const used = new Set<number>(); // character positions already claimed

  for (const { pattern, name } of needles) {
    // Also try with Tamil suffix stripped versions in the text
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(
      `(?<=^|[\\s,])${escaped}(?:-(ukku|oda|ku|ai|a))?(?=[\\s,]|$)`,
      'gi',
    );

    let match: RegExpExecArray | null;
    while ((match = re.exec(lower)) !== null) {
      const start = match.index;
      const end = start + match[0].length;

      // Skip if any character in this span is already used
      let overlap = false;
      for (let i = start; i < end; i++) {
        if (used.has(i)) { overlap = true; break; }
      }
      if (overlap) continue;

      // Check this isn't a speaker word
      const matchedWord = stripTamilSuffix(match[0].trim());
      if (resolveSpeaker(matchedWord)) continue;

      // Mark positions used
      for (let i = start; i < end; i++) used.add(i);

      results.push({ member: name, start, end });
    }
  }

  // Fuzzy fallback for misspelled member names (e.g. "karthink" -> "Karthik")
  const wordRe = /[a-zA-Z]{4,}(?:-(?:ukku|oda|ku|ai|a))?/g;
  let wMatch: RegExpExecArray | null;
  while ((wMatch = wordRe.exec(text)) !== null) {
    const start = wMatch.index;
    const end = start + wMatch[0].length;
    let overlap = false;
    for (let i = start; i < end; i++) {
      if (used.has(i)) { overlap = true; break; }
    }
    if (overlap) continue;
    const cleaned = stripTamilSuffix(wMatch[0]);
    if (resolveSpeaker(cleaned)) continue;
    const resolved = resolveAlias(cleaned, members);
    if (resolved) {
      for (let i = start; i < end; i++) used.add(i);
      results.push({ member: resolved, start, end });
    }
  }

  // Sort by position
  results.sort((a, b) => a.start - b.start);
  return results;
}
