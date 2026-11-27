/**
 * Receipt allocation — split itemized receipts among members with proportional taxes,
 * service charge, tip, and discount.
 */

import type { Receipt } from '../types';
import { largestRemainder } from './money';

/**
 * Allocate receipt items to members, then distribute taxes + service_charge + tip - discount
 * proportionally to each member's item subtotal.
 */
export function allocateReceipt(
  receipt: Receipt,
  members: string[],
): Record<string, number> {
  const itemSubtotals: Record<string, number> = {};
  for (const member of members) {
    itemSubtotals[member] = 0;
  }

  for (const item of receipt.items) {
    const assignees =
      item.assigned_to && item.assigned_to.length > 0
        ? item.assigned_to
        : members;

    const totalItemPaise = item.amount_paise;
    const shares = largestRemainder(totalItemPaise, assignees.map(() => 1));

    assignees.forEach((member, i) => {
      itemSubtotals[member] = (itemSubtotals[member] ?? 0) + shares[i];
    });
  }

  const totalTax = receipt.taxes.reduce((sum, t) => sum + t.amount_paise, 0);
  const serviceCharge = receipt.service_charge_paise ?? 0;
  const tip = receipt.tip_paise ?? 0;
  const discount = receipt.discount_paise ?? 0;
  const netExtras = totalTax + serviceCharge + tip - discount;

  const memberNames = Object.keys(itemSubtotals);
  const proportions = memberNames.map((m) => itemSubtotals[m]);

  let extraShares: number[];
  if (netExtras === 0 || memberNames.length === 0) {
    extraShares = memberNames.map(() => 0);
  } else if (netExtras > 0) {
    extraShares = largestRemainder(netExtras, proportions);
  } else {
    // Negative net extras (e.g. discount > taxes): distribute magnitude and negate
    extraShares = largestRemainder(-netExtras, proportions).map((v) => -v);
  }

  const result: Record<string, number> = {};
  memberNames.forEach((member, i) => {
    result[member] = itemSubtotals[member] + extraShares[i];
  });

  return result;
}

/**
 * Validate that items + taxes + service_charge + tip - discount equals receipt.total_paise
 * within a tolerance of 100 paise (₹1).
 */
export function validateReceipt(
  receipt: Receipt,
  tolerancePaise = 100,
): { valid: boolean; computed_paise: number; diff_paise: number; message?: string } {
  const itemsTotal = receipt.items.reduce((sum, item) => sum + item.amount_paise, 0);
  const taxTotal = receipt.taxes.reduce((sum, tax) => sum + tax.amount_paise, 0);
  const serviceCharge = receipt.service_charge_paise ?? 0;
  const tip = receipt.tip_paise ?? 0;
  const discount = receipt.discount_paise ?? 0;

  const computedTotal = itemsTotal + taxTotal + serviceCharge + tip - discount;
  const diff = Math.abs(computedTotal - receipt.total_paise);

  if (diff > tolerancePaise) {
    return {
      valid: false,
      computed_paise: computedTotal,
      diff_paise: diff,
      message: `Items + extras (${(computedTotal / 100).toFixed(2)}) differs from receipt total (${(receipt.total_paise / 100).toFixed(2)}) by ₹${(diff / 100).toFixed(2)}`,
    };
  }

  return { valid: true, computed_paise: computedTotal, diff_paise: diff };
}

/**
 * Return the hardcoded sample receipt for demo/testing.
 * Subtotal 1140.00 + GST 5% (57.00) + Service charge 10% (114.00) = 1311.00.
 */
export function getSampleReceipt(): Receipt {
  return {
    merchant: 'Spice Garden Demo',
    items: [
      { name: 'Paneer Butter Masala', amount_paise: 30000, quantity: 1 },
      { name: 'Chicken Biryani', amount_paise: 40000, quantity: 1 },
      { name: 'Butter Naan', amount_paise: 20000, quantity: 4 },
      { name: 'Lime Soda', amount_paise: 24000, quantity: 4 },
    ],
    taxes: [
      { name: 'GST', rate_percent: 5, amount_paise: 5700 },
      { name: 'Service charge', rate_percent: 10, amount_paise: 11400 },
    ],
    total_paise: 131100,
  };
}
