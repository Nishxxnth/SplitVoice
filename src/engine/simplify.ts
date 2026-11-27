/**
 * Debt simplification — minimize the number of transfers to settle all debts.
 */

import type { Transfer } from '../types';

/**
 * Greedy simplification: repeatedly match the largest creditor with the largest debtor.
 * Returns transfers sorted by amount descending.
 */
export function greedySimplify(balances: Record<string, number>): Transfer[] {
  // Work with mutable copy, only non-zero entries
  const bal: Record<string, number> = {};
  for (const [member, amount] of Object.entries(balances)) {
    if (amount !== 0) {
      bal[member] = amount;
    }
  }

  const transfers: Transfer[] = [];

  while (true) {
    // Find max creditor (most positive) and max debtor (most negative)
    let maxCreditor = '';
    let maxCredit = 0;
    let maxDebtor = '';
    let maxDebt = 0; // will be negative

    for (const [member, amount] of Object.entries(bal)) {
      if (amount > maxCredit) {
        maxCredit = amount;
        maxCreditor = member;
      }
      if (amount < maxDebt) {
        maxDebt = amount;
        maxDebtor = member;
      }
    }

    if (maxCredit === 0 || maxDebt === 0) break;

    const transferAmount = Math.min(maxCredit, -maxDebt);
    transfers.push({ from: maxDebtor, to: maxCreditor, amount_paise: transferAmount });

    bal[maxCreditor] -= transferAmount;
    bal[maxDebtor] += transferAmount;

    if (bal[maxCreditor] === 0) delete bal[maxCreditor];
    if (bal[maxDebtor] === 0) delete bal[maxDebtor];
  }

  // Sort by amount descending
  transfers.sort((a, b) => b.amount_paise - a.amount_paise);

  return transfers;
}

/**
 * Bitmask DP simplification for ≤ 12 non-zero members.
 * Finds the maximum number of disjoint zero-sum subsets,
 * yielding the minimum number of transfers = n - maxSubsets.
 */
function bitmaskSimplify(balances: Record<string, number>): Transfer[] {
  const entries = Object.entries(balances).filter(([, v]) => v !== 0);
  const n = entries.length;

  if (n === 0) return [];

  const vals = entries.map(([, v]) => v);
  const names = entries.map(([k]) => k);
  const totalMask = (1 << n) - 1;

  // Precompute sum for every bitmask
  const sum = new Int32Array(1 << n);
  for (let mask = 1; mask <= totalMask; mask++) {
    const lsb = mask & -mask;
    const bit = Math.log2(lsb);
    sum[mask] = sum[mask ^ lsb] + vals[bit];
  }

  // DP: dp[mask] = max number of disjoint zero-sum subsets covering exactly mask
  const dp = new Int32Array(1 << n).fill(-1);
  dp[0] = 0;

  for (let mask = 1; mask <= totalMask; mask++) {
    // Enumerate all non-empty submasks of mask
    for (let sub = mask; sub > 0; sub = (sub - 1) & mask) {
      if (sum[sub] === 0 && dp[mask ^ sub] >= 0) {
        const candidate = dp[mask ^ sub] + 1;
        if (candidate > dp[mask]) {
          dp[mask] = candidate;
        }
      }
    }
  }

  // Reconstruct partition: find the submasks that form the optimal partition
  const groups: number[][] = [];
  let remaining = totalMask;

  while (remaining !== 0) {
    // Find a submask that is part of the optimal solution
    let found = false;
    for (let sub = remaining; sub > 0; sub = (sub - 1) & remaining) {
      if (sum[sub] === 0 && dp[remaining ^ sub] === dp[remaining] - 1) {
        // This submask is part of the optimal partition
        const group: number[] = [];
        for (let i = 0; i < n; i++) {
          if (sub & (1 << i)) group.push(i);
        }
        groups.push(group);
        remaining = remaining ^ sub;
        found = true;
        break;
      }
    }

    if (!found) {
      // Remaining members form a single group (shouldn't happen if balances sum to 0)
      const group: number[] = [];
      for (let i = 0; i < n; i++) {
        if (remaining & (1 << i)) group.push(i);
      }
      groups.push(group);
      break;
    }
  }

  // Within each group, use greedy to find transfers
  const transfers: Transfer[] = [];

  for (const group of groups) {
    const groupBal: Record<string, number> = {};
    for (const idx of group) {
      groupBal[names[idx]] = vals[idx];
    }
    transfers.push(...greedySimplify(groupBal));
  }

  // Sort by amount descending
  transfers.sort((a, b) => b.amount_paise - a.amount_paise);

  return transfers;
}

/**
 * Simplify debts to fewest transfers.
 * Uses bitmask DP for ≤ 12 non-zero members, greedy otherwise.
 */
export function simplifyDebts(balances: Record<string, number>): Transfer[] {
  const nonZeroCount = Object.values(balances).filter((v) => v !== 0).length;

  if (nonZeroCount === 0) return [];

  if (nonZeroCount <= 12) {
    return bitmaskSimplify(balances);
  }

  return greedySimplify(balances);
}
