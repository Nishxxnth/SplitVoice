/**
 * Human-readable explanation of a member's balance from the event log.
 */

import type { AppEvent } from '../types';
import { formatPaise } from './money';

/**
 * Generate a multi-line explanation of a member's balance across all events.
 */
export function explainMember(member: string, events: AppEvent[]): string {
  const lines: string[] = [];
  let totalBalance = 0;
  let found = false;

  for (const event of events) {
    switch (event.type) {
      case 'add_expense': {
        const paid = event.payers
          .filter((p) => p.member === member)
          .reduce((sum, p) => sum + p.amount_paise, 0);
        const share = event.shares[member] ?? 0;

        if (paid > 0 || share > 0) {
          found = true;
          const net = paid - share;
          totalBalance += net;

          lines.push(`• ${event.description}`);
          lines.push(`  Total: ${formatPaise(event.total_paise)}`);
          lines.push(`  Your share: ${formatPaise(share)}`);
          lines.push(`  You paid: ${formatPaise(paid)}`);
          if (event.source === 'receipt' && event.receipt_items && event.receipt_items.length > 0) {
            const myItems = event.receipt_items
              .filter((ri) => ri.assigned_to.includes(member))
              .map((ri) => `${ri.name} (${formatPaise(ri.amount_paise)})`);
            if (myItems.length > 0) {
              lines.push(`  Items: ${myItems.join(', ')}`);
            }
          }
          lines.push(`  Net: ${formatPaise(net)}`);
          lines.push('');
        }
        break;
      }

      case 'undo': {
        const comp = event.compensating;
        const paid = comp.payers
          .filter((p) => p.member === member)
          .reduce((sum, p) => sum + p.amount_paise, 0);
        const share = comp.shares[member] ?? 0;

        if (paid > 0 || share > 0) {
          found = true;
          const net = -(paid - share);
          totalBalance += net;

          lines.push(`• [Undone] ${comp.description}`);
          lines.push(`  Total: ${formatPaise(comp.total_paise)}`);
          lines.push(`  Your share: ${formatPaise(share)} (reversed)`);
          lines.push(`  You paid: ${formatPaise(paid)} (reversed)`);
          lines.push(`  Net: ${formatPaise(net)}`);
          lines.push('');
        }
        break;
      }

      case 'settlement': {
        if (event.from === member) {
          found = true;
          totalBalance += event.amount_paise;
          lines.push(`• Settlement: You paid ${formatPaise(event.amount_paise)} to ${event.to}`);
          lines.push('');
        } else if (event.to === member) {
          found = true;
          totalBalance -= event.amount_paise;
          lines.push(`• Settlement: ${event.from} paid you ${formatPaise(event.amount_paise)}`);
          lines.push('');
        }
        break;
      }
    }
  }

  if (!found) {
    return `No expenses found for ${member}.`;
  }

  lines.push('---');
  if (totalBalance > 0) {
    lines.push(`Total: You are owed ${formatPaise(totalBalance)}`);
  } else if (totalBalance < 0) {
    lines.push(`Total: You owe ${formatPaise(-totalBalance)}`);
  } else {
    lines.push('Total: You are settled up!');
  }

  return lines.join('\n');
}
