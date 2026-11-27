/**
 * normalise.ts – Text normalisation for multilingual voice transcripts.
 *
 * Pipeline:
 *  1. Unicode NFC normalisation
 *  2. Devanagari / Tamil digit → ASCII
 *  3. Strip currency symbols ₹ $
 *  4. Remove commas inside numbers ("2,400" → "2400")
 *  5. Expand "k" suffix ("2k" → "2000", "1.5k" → "1500")
 *  6. Collapse whitespace, trim
 *  7. Lowercase
 */

export function normalise(text: string): string {
  // 1. Unicode NFC normalisation
  let out = text.normalize('NFC');

  // 2a. Devanagari digits ०-९ → 0-9
  out = out.replace(/[०-९]/g, (ch) =>
    String(ch.charCodeAt(0) - 0x0966),
  );

  // 2b. Tamil digits ௦-௯ → 0-9
  out = out.replace(/[௦-௯]/g, (ch) =>
    String(ch.charCodeAt(0) - 0x0BE6),
  );

  // 2c. Tamil-script transliterations & common native expense/fraction terms
  const TAMIL_TRANSLITERATIONS: Array<[RegExp, string]> = [
    [/டின்னர்/g, 'dinner'],
    [/லஞ்ச்/g, 'lunch'],
    [/ஹோட்டல்/g, 'hotel'],
    [/கேப்/g, 'cab'],
    [/ஆட்டோ/g, 'auto'],
    [/பெட்ரோல்/g, 'petrol'],
    [/ரெண்ட்/g, 'rent'],
    [/டீ/g, 'tea'],
    [/காபி/g, 'coffee'],
    [/ரூபாய்|ரூபா/g, 'rs'],
    [/முக்கால்/g, '3/4'],
    [/रुपये|रुपए|रूपये/g, 'rs'],
    [/तीन\s+चौथाई/g, '3/4'],
    [/होटल/g, 'hotel'],
    [/डिनर/g, 'dinner'],
    [/ऑटो/g, 'auto'],
    [/पेट्रोल/g, 'petrol'],
    [/किराया/g, 'rent'],
    [/चाय/g, 'tea'],
  ];
  for (const [re, rep] of TAMIL_TRANSLITERATIONS) {
    out = out.replace(re, rep);
  }

  // 3. Remove currency symbols
  out = out.replace(/[₹$]/g, '');

  // 4. Remove commas between digits ("2,400" → "2400")
  out = out.replace(/(\d),(\d)/g, '$1$2');
  // Handle numbers with multiple commas like "1,00,000"
  out = out.replace(/(\d),(\d)/g, '$1$2');

  // 5. Expand "k" suffix: "2k" → "2000", "1.5k" → "1500"
  out = out.replace(/(\d+(?:\.\d+)?)k\b/gi, (_match, num) => {
    return String(Math.round(parseFloat(num) * 1000));
  });

  // 6 & 7. Lowercase, collapse whitespace, trim
  out = out.toLowerCase();
  out = out.replace(/\s+/g, ' ').trim();

  return out;
}
