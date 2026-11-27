/**
 * Balance computation from the event log.
 * Positive balance = owed money (others owe you).
 * Negative balance = owes money (you owe others).
 */

import type { AppEvent, ExpenseEvent } from '../types';

/**
 * Apply an expense event to balances (add or subtract based on sign).
 */
function applyExpense(
  balances: Record<string, number>,
  expense: ExpenseEvent,
  sign: 1 | -1,
): void {
  // Payers: they paid, so their balance increases (they are owed back)
  for (const payer of expense.payers) {
    balances[payer.member] = (balances[payer.member] ?? 0) + sign * payer.amount_paise;
  }

  // Shares: each member's share is what they consumed, so balance decreases
  for (const [member, share] of Object.entries(expense.shares)) {
    balances[member] = (balances[member] ?? 0) - sign * share;
  }
}

/**
 * Compute net balances from a list of events.
 *
 * @returns Record mapping member name → net balance in paise.
 */
export function computeBalances(events: AppEvent[]): Record<string, number> {
  const balances: Record<string, number> = {};

  for (const event of events) {
    switch (event.type) {
      case 'add_expense':
        applyExpense(balances, event, 1);
        break;

      case 'undo':
        // Reverse the compensating expense
        applyExpense(balances, event.compensating, -1);
        break;

      case 'settlement':
        // from pays to: from's balance goes up (debt reduced), to's balance goes down
        balances[event.from] = (balances[event.from] ?? 0) + event.amount_paise;
        balances[event.to] = (balances[event.to] ?? 0) - event.amount_paise;
        break;
    }
  }

  return balances;
}

/**
 * Assert that all balances sum to zero (the fundamental invariant).
 */
export function assertBalancesZero(balances: Record<string, number>): boolean {
  const sum = Object.values(balances).reduce((a, b) => a + b, 0);
  return sum === 0;
}
