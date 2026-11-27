/**
 * Split computation — determines each participant's share of an expense.
 */

import type { Split } from '../types';
import { largestRemainder } from './money';

/**
 * Compute each participant's share in paise.
 *
 * @param total_paise  - Total expense in paise.
 * @param participants - All participants (before exclusions).
 * @param split        - The split configuration.
 * @param exclusions   - Members to exclude from the split.
 * @returns Record mapping member name → their share in paise.
 */
export function computeShares(
  total_paise: number,
  participants: string[],
  split: Split,
  exclusions?: string[],
): Record<string, number> {
  const excluded = new Set(exclusions ?? []);
  const active = participants.filter((p) => !excluded.has(p));

  if (active.length === 0) {
    return {};
  }

  const values = split.values ?? {};

  switch (split.type) {
    case 'equal': {
      const proportions = active.map(() => 1);
      const amounts = largestRemainder(total_paise, proportions);
      const result: Record<string, number> = {};
      active.forEach((member, i) => {
        result[member] = amounts[i];
      });
      return result;
    }

    case 'exact': {
      const result: Record<string, number> = {};
      for (const member of active) {
        result[member] = values[member] ?? 0;
      }
      return result;
    }

    case 'percent': {
      const proportions = active.map((m) => values[m] ?? 0);
      const amounts = largestRemainder(total_paise, proportions);
      const result: Record<string, number> = {};
      active.forEach((member, i) => {
        result[member] = amounts[i];
      });
      return result;
    }

    case 'shares': {
      const proportions = active.map((m) => values[m] ?? 1);
      const amounts = largestRemainder(total_paise, proportions);
      const result: Record<string, number> = {};
      active.forEach((member, i) => {
        result[member] = amounts[i];
      });
      return result;
    }

    default:
      throw new Error(`Unknown split type: ${(split as Split).type}`);
  }
}
