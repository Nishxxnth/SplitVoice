/**
 * vendors.ts — Cumulative running vendor tabs ("Who I Owe") in Personal Ledger.
 */

import type { Contact, ExpenseCategory, PersonalExpense, VendorTab } from '../types';
import { generateId } from './eventlog';

const VENDOR_TABS_KEY = 'splitvoice_vendor_tabs';

const BUILTIN_VENDOR_KEYWORDS: Array<{ keyword: string; canonical: string; category: ExpenseCategory }> = [
  { keyword: 'milkman', canonical: 'Milkman', category: 'Groceries' },
  { keyword: 'paal kaaran', canonical: 'Milkman', category: 'Groceries' },
  { keyword: 'paalkaran', canonical: 'Milkman', category: 'Groceries' },
  { keyword: 'doodhwala', canonical: 'Milkman', category: 'Groceries' },
  { keyword: 'water can', canonical: 'Water Can', category: 'Groceries' },
  { keyword: 'newspaper', canonical: 'Newspaper', category: 'Bills' },
  { keyword: 'maid', canonical: 'Maid', category: 'Bills' },
  { keyword: 'dhobi', canonical: 'Dhobi', category: 'Bills' },
  { keyword: 'cook', canonical: 'Cook', category: 'Bills' },
];

function hasStorage(): boolean {
  return typeof localStorage !== 'undefined';
}

export function loadVendorTabs(): VendorTab[] {
  if (!hasStorage()) return [];
  try {
    const raw = localStorage.getItem(VENDOR_TABS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveVendorTabs(tabs: VendorTab[]): void {
  if (!hasStorage()) return;
  localStorage.setItem(VENDOR_TABS_KEY, JSON.stringify(tabs));
}

export function matchVendorInText(
  description: string,
  contacts: Contact[],
): { vendorName: string; vendorId: string; upiId?: string; category?: ExpenseCategory } | null {
  const lower = description.toLowerCase();

  // 1. Check all saved contacts (vendors first, then people) by name or alias
  const ordered = [
    ...contacts.filter((c) => c.role === 'vendor'),
    ...contacts.filter((c) => c.role === 'person'),
  ];
  for (const c of ordered) {
    const names = [c.name, ...c.aliases];
    if (names.some((n) => n && lower.includes(n.toLowerCase()))) {
      return { vendorName: c.name, vendorId: c.id, upiId: c.upiId };
    }
  }

  // 2. Check built-in vendor keywords
  for (const vk of BUILTIN_VENDOR_KEYWORDS) {
    if (lower.includes(vk.keyword)) {
      return {
        vendorName: vk.canonical,
        vendorId: `vendor-${vk.canonical.toLowerCase().replace(/\s+/g, '-')}`,
        category: vk.category,
      };
    }
  }

  return null;
}

/**
 * Record a vendor charge in BOTH PersonalExpense list AND cumulative VendorTab.
 */
export function recordVendorCharge(
  vendorName: string,
  vendorId: string,
  description: string,
  amountPaise: number,
  category: ExpenseCategory,
  tabs: VendorTab[],
  personalExpenses: PersonalExpense[],
): { tabs: VendorTab[]; personalExpenses: PersonalExpense[] } {
  const now = Date.now();
  const expense: PersonalExpense = {
    id: generateId(),
    timestamp: now,
    description,
    amount_paise: amountPaise,
    category,
  };

  const existingIdx = tabs.findIndex(
    (t) => t.vendorId === vendorId || t.vendorName.toLowerCase() === vendorName.toLowerCase(),
  );

  const historyEntry = {
    id: generateId(),
    timestamp: now,
    type: 'charge' as const,
    description,
    amount_paise: amountPaise,
  };

  let nextTabs: VendorTab[];
  if (existingIdx !== -1) {
    const existing = tabs[existingIdx];
    nextTabs = tabs.map((t, i) =>
      i === existingIdx
        ? {
            ...existing,
            balance_paise: existing.balance_paise + amountPaise,
            history: [...existing.history, historyEntry],
          }
        : t,
    );
  } else {
    nextTabs = [
      ...tabs,
      {
        vendorId,
        vendorName,
        balance_paise: amountPaise,
        history: [historyEntry],
      },
    ];
  }

  return {
    tabs: nextTabs,
    personalExpenses: [...personalExpenses, expense],
  };
}

/**
 * Record a full or partial payment to a vendor.
 * Subtracts from the vendor's running tab WITHOUT duplicating a PersonalExpense.
 */
export function recordVendorPayment(
  vendorNameOrId: string,
  amountPaise: number | undefined,
  tabs: VendorTab[],
): { tabs: VendorTab[]; paidPaise: number; vendorName: string } | null {
  const lower = vendorNameOrId.toLowerCase();
  const idx = tabs.findIndex(
    (t) =>
      t.vendorId === vendorNameOrId ||
      t.vendorName.toLowerCase() === lower ||
      t.vendorName.toLowerCase().includes(lower),
  );
  if (idx === -1) return null;

  const target = tabs[idx];
  const payAmt = amountPaise !== undefined ? amountPaise : Math.max(0, target.balance_paise);

  const nextTabs = tabs.map((t, i) =>
    i === idx
      ? {
          ...t,
          balance_paise: Math.max(0, t.balance_paise - payAmt),
          history: [
            ...t.history,
            {
              id: generateId(),
              timestamp: Date.now(),
              type: 'payment' as const,
              description: `Paid ${target.vendorName}`,
              amount_paise: payAmt,
            },
          ],
        }
      : t,
  );

  return {
    tabs: nextTabs,
    paidPaise: payAmt,
    vendorName: target.vendorName,
  };
}
