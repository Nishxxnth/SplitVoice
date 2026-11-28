/**
 * Receipt allocation — split itemized receipts among members with quantity/unit/share modes
 * and proportional taxes, service charge, tip, and discount.
 */

import type { Receipt, ReceiptItem } from '../types';
import { largestRemainder } from './money';

export function getItemLineTotalPaise(item: ReceiptItem): number {
  return item.line_total_paise ?? item.amount_paise;
}

export function getItemQty(item: ReceiptItem): number {
  return item.qty ?? item.quantity ?? 1;
}

/**
 * Allocate receipt items to members using equal, units, or shares mode,
 * then distribute taxes + service_charge + tip - discount proportionally.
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
    const totalItemPaise = getItemLineTotalPaise(item);
    const mode = item.assignment_mode || 'equal';

    if (mode === 'units' && item.unit_assignments && Object.keys(item.unit_assignments).length > 0) {
      const qty = Math.max(1, getItemQty(item));
      const entries = Object.entries(item.unit_assignments).filter(([, u]) => u > 0);
      const assignedUnits = entries.reduce((s, [, u]) => s + u, 0);

      if (assignedUnits > qty) {
        throw new Error(`Assigned units (${assignedUnits}) exceed item quantity (${qty}) for ${item.name}`);
      }

      const remainingUnits = qty - assignedUnits;
      if (remainingUnits === 0) {
        const shares = largestRemainder(
          totalItemPaise,
          entries.map(([, u]) => u),
        );
        entries.forEach(([member], i) => {
          itemSubtotals[member] = (itemSubtotals[member] ?? 0) + shares[i];
        });
      } else {
        // Assign proportional shares to explicitly assigned units, split remaining units equally among unassigned (or all) members
        const assignedSet = new Set(entries.map(([m]) => m));
        const unassigned = members.filter((m) => !assignedSet.has(m));
        const remainderPool = unassigned.length > 0 ? unassigned : members;

        const weights: Array<{ member: string; weight: number }> = entries.map(([m, u]) => ({
          member: m,
          weight: u * remainderPool.length,
        }));
        for (const m of remainderPool) {
          const existing = weights.find((w) => w.member === m);
          if (existing) {
            existing.weight += remainingUnits;
          } else {
            weights.push({ member: m, weight: remainingUnits });
          }
        }

        const shares = largestRemainder(
          totalItemPaise,
          weights.map((w) => w.weight),
        );
        weights.forEach((w, i) => {
          itemSubtotals[w.member] = (itemSubtotals[w.member] ?? 0) + shares[i];
        });
      }
      continue;
    }

    if (mode === 'shares' && item.share_weights && Object.keys(item.share_weights).length > 0) {
      const entries = Object.entries(item.share_weights).filter(([, w]) => w > 0);
      if (entries.length > 0) {
        const shares = largestRemainder(
          totalItemPaise,
          entries.map(([, w]) => w),
        );
        entries.forEach(([member], i) => {
          itemSubtotals[member] = (itemSubtotals[member] ?? 0) + shares[i];
        });
        continue;
      }
    }

    // Default: equal among assigned_to (or all members)
    const assignees =
      item.assigned_to && item.assigned_to.length > 0
        ? item.assigned_to
        : members;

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
  const itemsTotal = receipt.items.reduce((sum, item) => sum + getItemLineTotalPaise(item), 0);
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
      {
        id: 'item-1',
        name: 'Paneer Butter Masala',
        amount_paise: 30000,
        quantity: 1,
        qty: 1,
        unit_price_paise: 30000,
        line_total_paise: 30000,
      },
      {
        id: 'item-2',
        name: 'Chicken Biryani',
        amount_paise: 40000,
        quantity: 1,
        qty: 1,
        unit_price_paise: 40000,
        line_total_paise: 40000,
      },
      {
        id: 'item-3',
        name: 'Butter Naan',
        amount_paise: 20000,
        quantity: 4,
        qty: 4,
        unit_price_paise: 5000,
        line_total_paise: 20000,
      },
      {
        id: 'item-4',
        name: 'Lime Soda',
        amount_paise: 24000,
        quantity: 4,
        qty: 4,
        unit_price_paise: 6000,
        line_total_paise: 24000,
      },
    ],
    taxes: [
      { name: 'GST', rate_percent: 5, amount_paise: 5700 },
      { name: 'Service charge', rate_percent: 10, amount_paise: 11400 },
    ],
    total_paise: 131100,
  };
}
