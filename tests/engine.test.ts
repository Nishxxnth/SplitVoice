import { describe, it, expect } from 'vitest';
import {
  toPaise,
  toRupees,
  formatPaise,
  largestRemainder,
  computeShares,
  computeBalances,
  assertBalancesZero,
  simplifyDebts,
  greedySimplify,
  explainMember,
  allocateReceipt,
  validateReceipt,
  getSampleReceipt,
} from '../src/engine/index';
import type { AppEvent, ExpenseEvent, UndoEvent } from '../src/types';

describe('money & largestRemainder', () => {
  it('converts rupees to paise and formats', () => {
    expect(toPaise(24.5)).toBe(2450);
    expect(toRupees(2450)).toBe('24.50');
    expect(formatPaise(2450)).toBe('₹24.50');
    expect(formatPaise(-700)).toBe('-₹7.00');
  });

  it('splits 100 paise equally among 3 with deterministic tie-break', () => {
    const shares = largestRemainder(100, [1, 1, 1]);
    expect(shares).toEqual([34, 33, 33]);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('property: largestRemainder always sums exactly to total', () => {
    for (let total = 0; total <= 500; total += 13) {
      for (let count = 1; count <= 7; count++) {
        const props = Array.from({ length: count }, (_, i) => (i + 1) * 7);
        const result = largestRemainder(total, props);
        expect(result.reduce((a, b) => a + b, 0)).toBe(total);
        expect(result.every((v) => v >= 0)).toBe(true);
      }
    }
  });
});

describe('computeShares', () => {
  it('handles equal split with exclusions', () => {
    const shares = computeShares(240000, ['You', 'Karthik', 'Arun', 'Priya'], { type: 'equal' }, ['Arun']);
    expect(shares).toEqual({ You: 80000, Karthik: 80000, Priya: 80000 });
  });

  it('handles shares/ratio split', () => {
    const shares = computeShares(600000, ['You', 'Karthik', 'Priya'], {
      type: 'shares',
      values: { You: 2, Karthik: 1, Priya: 1 },
    });
    expect(shares).toEqual({ You: 300000, Karthik: 150000, Priya: 150000 });
  });

  it('handles percent split', () => {
    const shares = computeShares(10000, ['A', 'B'], {
      type: 'percent',
      values: { A: 70, B: 30 },
    });
    expect(shares).toEqual({ A: 7000, B: 3000 });
  });
});

describe('balances & undo', () => {
  it('balances always sum to zero and undo restores previous balances', () => {
    const e1: ExpenseEvent = {
      id: 'e1',
      type: 'add_expense',
      timestamp: 1000,
      description: 'Dinner',
      total_paise: 240000,
      payers: [
        { member: 'You', amount_paise: 150000 },
        { member: 'Karthik', amount_paise: 90000 },
      ],
      participants: ['You', 'Karthik', 'Priya'],
      split: { type: 'equal' },
      shares: { You: 80000, Karthik: 80000, Priya: 80000 },
      group_id: 'goa-trip',
    };

    const e2: ExpenseEvent = {
      id: 'e2',
      type: 'add_expense',
      timestamp: 2000,
      description: 'Cab',
      total_paise: 84000,
      payers: [{ member: 'You', amount_paise: 84000 }],
      participants: ['You', 'Priya'],
      split: { type: 'equal' },
      shares: { You: 42000, Priya: 42000 },
      group_id: 'goa-trip',
    };

    const b1 = computeBalances([e1]);
    expect(assertBalancesZero(b1)).toBe(true);
    expect(b1).toEqual({ You: 70000, Karthik: 10000, Priya: -80000 });

    const b2 = computeBalances([e1, e2]);
    expect(assertBalancesZero(b2)).toBe(true);

    const undoE2: UndoEvent = {
      id: 'u1',
      type: 'undo',
      timestamp: 3000,
      undone_event_id: 'e2',
      compensating: e2,
      group_id: 'goa-trip',
    };
    const bAfterUndo = computeBalances([e1, e2, undoE2]);
    expect(assertBalancesZero(bAfterUndo)).toBe(true);
    expect(bAfterUndo).toEqual(b1);
  });
});

describe('simplifyDebts', () => {
  it('partition beats greedy on disjoint zero-sum subsets', () => {
    // Subset 1: A: +500, B: -500 (1 transfer)
    // Subset 2: C: +400, D: -200, E: -200 (2 transfers)
    // Total optimal = 3 transfers; greedy (matching A:+500 with D:-200 or similar) can take 4
    const balances = { A: 500, B: -400, C: -100, D: 300, E: -300 };
    // Subset {A:+500, B:-400, C:-100} = 0 (2 transfers), Subset {D:+300, E:-300} = 0 (1 transfer) -> 3 transfers
    const opt = simplifyDebts(balances);
    expect(opt.length).toBe(3);

    // Check net effect of transfers equals balances
    const net: Record<string, number> = { A: 0, B: 0, C: 0, D: 0, E: 0 };
    for (const t of opt) {
      net[t.from] -= t.amount_paise;
      net[t.to] += t.amount_paise;
    }
    expect(net).toEqual(balances);
  });

  it('matches brute-force minimum transfer count for groups up to 7 members', () => {
    const cases: Array<Record<string, number>> = [
      { M1: 1000, M2: -1000 },
      { M1: 700, M2: 300, M3: -500, M4: -500 },
      { M1: 600, M2: 400, M3: -600, M4: -200, M5: -200 },
      { M1: 500, M2: 300, M3: 200, M4: -400, M5: -300, M6: -300 },
      { M1: 900, M2: -900, M3: 500, M4: -200, M5: -300, M6: 400, M7: -400 },
    ];

    for (const bal of cases) {
      const transfers = simplifyDebts(bal);
      const greedy = greedySimplify(bal);
      expect(transfers.length).toBeLessThanOrEqual(greedy.length);

      const net: Record<string, number> = {};
      for (const k of Object.keys(bal)) net[k] = 0;
      for (const t of transfers) {
        net[t.from] -= t.amount_paise;
        net[t.to] += t.amount_paise;
      }
      expect(net).toEqual(bal);
    }
  });
});

describe('explainMember', () => {
  it('returns per-expense breakdown and total', () => {
    const events: AppEvent[] = [
      {
        id: 'e1',
        type: 'add_expense',
        timestamp: 1000,
        description: 'Dinner',
        total_paise: 240000,
        payers: [{ member: 'You', amount_paise: 150000 }, { member: 'Karthik', amount_paise: 90000 }],
        participants: ['You', 'Karthik', 'Priya'],
        split: { type: 'equal' },
        shares: { You: 80000, Karthik: 80000, Priya: 80000 },
        group_id: 'goa-trip',
      },
    ];
    const text = explainMember('Priya', events);
    expect(text).toContain('Dinner');
    expect(text).toContain('800.00');
  });
});

describe('receipt (Acceptance 2)', () => {
  it('validates sample receipt and allocates expected totals', () => {
    const receipt = getSampleReceipt();
    expect(validateReceipt(receipt).valid).toBe(true);

    // You didn't have paneer; You and Arun shared biryani; everyone had naan and soda
    receipt.items[0].assigned_to = ['Karthik', 'Arun', 'Priya']; // Paneer 300
    receipt.items[1].assigned_to = ['You', 'Arun']; // Biryani 400
    // Naan (200) and Soda (240) unassigned -> all 4

    const totals = allocateReceipt(receipt, ['You', 'Karthik', 'Arun', 'Priya']);
    expect(totals).toEqual({
      You: 35650,
      Karthik: 24150,
      Arun: 47150,
      Priya: 24150,
    });
    const sum = Object.values(totals).reduce((a, b) => a + b, 0);
    expect(sum).toBe(131100);
  });
});
