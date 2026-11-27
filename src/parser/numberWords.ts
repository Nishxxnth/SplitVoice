/**
 * numberWords.ts – Replace Hindi / Tamil / English number words with digits.
 *
 * Order of operations:
 *  1. Special compound forms (dedh, dhai/dhaai, sava, paune, sade/saadhe)
 *  2. Simple multiplied forms  (do sau, teen hazaar, irunooru …)
 *  3. Standalone number words
 */

// ── lookup tables ──────────────────────────────────────────────

const BASIC: Record<string, number> = {
  // English
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90,

  // Hindi basic
  ek: 1, do: 2, teen: 3, chaar: 4, paanch: 5,
  chhe: 6, saat: 7, aath: 8, nau: 9, das: 10,

  // Hindi teens / tens
  gyarah: 11, barah: 12, terah: 13, chaudah: 14, pandrah: 15,
  solah: 16, satrah: 17, atharah: 18, unnis: 19, bees: 20,
  pachees: 25, tees: 30, chalees: 40, pachaas: 50,
  saath: 60, sattar: 70, assi: 80, nabbe: 90,

  // Tamil basic
  ondru: 1, rendu: 2, moondru: 3, naangu: 4, ainthu: 5,

  // Native Tamil script
  'ஒன்று': 1, 'இரண்டு': 2, 'ரெண்டு': 2, 'மூன்று': 3, 'நான்கு': 4, 'ஐந்து': 5,
  'பத்து': 10, 'இருபது': 20, 'ஐம்பது': 50,

  // Native Devanagari Hindi script
  'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5,
  'छह': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10,
  'बीस': 20, 'पचास': 50,
};

const MULTIPLIERS: Record<string, number> = {
  hundred: 100, thousand: 1000,
  sau: 100, hazaar: 1000, lakh: 100000,
  nooru: 100, aayiram: 1000,
  'நூறு': 100, 'ஆயிரம்': 1000,
  'सौ': 100, 'हज़ार': 1000, 'हजार': 1000, 'लाख': 100000,
};

// Tamil & Hindi compound hundreds/thousands
const TAMIL_COMPOUNDS: Record<string, number> = {
  irunooru: 200, munnooru: 300, naanooru: 400, ainnooru: 500,
  'நூறு': 100, 'இருநூறு': 200, 'முன்னூறு': 300, 'நானூறு': 400, 'ஐநூறு': 500,
  'ஆயிரம்': 1000, 'ரெண்டாயிரம்': 2000, 'இரண்டாயிரம்': 2000, 'மூவாயிரம்': 3000,
  'நாலாயிரம்': 4000, 'ஐயாயிரம்': 5000, 'ஆறாயிரம்': 6000,
};

// ── helpers ────────────────────────────────────────────────────

/** Escape a string for safe use in a RegExp. */
function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Build a word-boundary pattern.  Uses \\b when the edges are ASCII;
 *  otherwise uses look-around for whitespace / string boundary. */
function wb(word: string): RegExp {
  return new RegExp(`(?<=^|\\s)${esc(word)}(?=\\s|,|$)`, 'gi');
}

/** Replace all occurrences, word-boundary-safe, returning the new string. */
function replaceWord(text: string, word: string, value: number): string {
  return text.replace(wb(word), String(value));
}

// ── main function ──────────────────────────────────────────────

export function convertNumberWords(text: string): string {
  let out = text;

  // ── 1. Special compound forms ───────────────────────────────

  // "dedh sau" = 150, "dedh hazaar" = 1500
  out = out.replace(/(?<=^|\s)dedh\s+(sau|hazaar)(?=\s|,|$)/gi, (_m, mult) => {
    return String(Math.round(1.5 * MULTIPLIERS[mult.toLowerCase()]));
  });

  // "dhai / dhaai" + multiplier
  out = out.replace(/(?<=^|\s)dha?ai\s+(sau|hazaar|lakh)(?=\s|,|$)/gi, (_m, mult) => {
    return String(Math.round(2.5 * MULTIPLIERS[mult.toLowerCase()]));
  });

  // "sava" (1.25×) — "sava sau" = 125, "sava do sau" = 225 (1.25 × 200)
  out = out.replace(
    /(?<=^|\s)sava\s+(?:(\w+)\s+)?(sau|hazaar|lakh)(?=\s|,|$)/gi,
    (_m, numWord, mult) => {
      const base = MULTIPLIERS[mult.toLowerCase()];
      if (numWord) {
        const n = BASIC[numWord.toLowerCase()];
        if (n !== undefined) {
          return String(Math.round((n + 0.25) * base));
        }
      }
      return String(Math.round(1.25 * base));
    },
  );

  // "paune" (subtract 0.25) — "paune do sau" = 175, "paune teen sau" = 275
  out = out.replace(
    /(?<=^|\s)paune\s+(\w+)\s+(sau|hazaar|lakh)(?=\s|,|$)/gi,
    (_m, numWord, mult) => {
      const n = BASIC[numWord.toLowerCase()];
      const base = MULTIPLIERS[mult.toLowerCase()];
      if (n !== undefined) {
        return String(Math.round((n - 0.25) * base));
      }
      return _m; // leave unchanged if not recognised
    },
  );

  // "sade / saadhe" (add 0.5) — "sade teen sau" = 350, "sade chaar sau" = 450
  out = out.replace(
    /(?<=^|\s)(?:sade|saadhe)\s+(\w+)\s+(sau|hazaar|lakh)(?=\s|,|$)/gi,
    (_m, numWord, mult) => {
      const n = BASIC[numWord.toLowerCase()];
      const base = MULTIPLIERS[mult.toLowerCase()];
      if (n !== undefined) {
        return String(Math.round((n + 0.5) * base));
      }
      return _m;
    },
  );

  // ── 2. Simple multiplied forms ──────────────────────────────

  // Tamil compound hundreds first (irunooru, munnooru, etc.)
  for (const [word, value] of Object.entries(TAMIL_COMPOUNDS)) {
    out = replaceWord(out, word, value);
  }

  // "<number-word> <multiplier>" → product   e.g. "do sau" → 200
  // We iterate multipliers from largest to smallest to avoid partial matches.
  const sortedMults = Object.entries(MULTIPLIERS).sort((a, b) => b[1] - a[1]);
  for (const [multWord, multVal] of sortedMults) {
    const pattern = new RegExp(
      `(?<=^|\\s)([^\\s,]+)\\s+${esc(multWord)}(?=\\s|,|$)`,
      'gi',
    );
    out = out.replace(pattern, (_m, numWord) => {
      const n = BASIC[numWord.toLowerCase()];
      if (n !== undefined) {
        return String(n * multVal);
      }
      // If the preceding word is already a digit string, multiply it
      if (/^\d+$/.test(numWord)) {
        return String(parseInt(numWord, 10) * multVal);
      }
      return _m; // leave unchanged
    });
  }

  // Also handle standalone multiplier words (e.g. just "sau" = 100)
  for (const [multWord, multVal] of sortedMults) {
    out = replaceWord(out, multWord, multVal);
  }

  // ── 3. Standalone number words ──────────────────────────────

  // Sort by length descending so "thirteen" is matched before "three"/"ten"
  const sortedBasic = Object.entries(BASIC).sort(
    (a, b) => b[0].length - a[0].length,
  );
  for (const [word, value] of sortedBasic) {
    out = replaceWord(out, word, value);
  }

  return out;
}
