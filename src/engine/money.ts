/**
 * Pure money utility functions.
 * All monetary values are in integer paise (1 rupee = 100 paise).
 */

/** Convert rupees to paise. */
export function toPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

/** Convert paise to rupees string with 2 decimal places. */
export function toRupees(paise: number): string {
  return (paise / 100).toFixed(2);
}

/** Format paise as ₹X.XX with negative handling (e.g. -₹7.00). */
export function formatPaise(paise: number): string {
  if (paise < 0) {
    return `-₹${toRupees(-paise)}`;
  }
  return `₹${toRupees(paise)}`;
}

/**
 * Distribute total_paise among proportions using largest-remainder method.
 * Guarantees the result always sums to exactly total_paise.
 *
 * Tie-break: lower array index wins (gets the extra paise first).
 *
 * Edge cases:
 *  - empty array → []
 *  - all-zero proportions → all zeros if total is 0, otherwise throw
 */
export function largestRemainder(total_paise: number, proportions: number[]): number[] {
  const n = proportions.length;
  if (n === 0) return [];

  const sum = proportions.reduce((a, b) => a + b, 0);

  if (sum === 0) {
    if (total_paise === 0) {
      return new Array(n).fill(0);
    }
    throw new Error('Cannot distribute non-zero total among all-zero proportions');
  }

  // Compute exact shares and floor them
  const exact = proportions.map((p) => (p / sum) * total_paise);
  const floored = exact.map((v) => Math.floor(v));
  const remainders = exact.map((v, i) => v - floored[i]);

  let leftover = total_paise - floored.reduce((a, b) => a + b, 0);

  // Build indices sorted by remainder descending, tie-break by lower index first
  const indices = Array.from({ length: n }, (_, i) => i);
  indices.sort((a, b) => {
    const diff = remainders[b] - remainders[a];
    if (diff !== 0) return diff;
    return a - b; // lower index wins
  });

  for (let i = 0; i < leftover; i++) {
    floored[indices[i]] += 1;
  }

  return floored;
}
