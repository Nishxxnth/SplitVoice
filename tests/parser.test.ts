import { describe, it, expect } from 'vitest';
import { normalise, convertNumberWords, parse } from '../src/parser/index';
import { computeShares, computeBalances, simplifyDebts } from '../src/engine/index';
import type { GroupMember, ExpenseEvent } from '../src/types';

const GOA_MEMBERS: GroupMember[] = [
  { name: 'You', aliases: [], upi_id: 'you@demo.upi' },
  { name: 'Karthik', aliases: ['Machi', 'Kartik'], upi_id: 'karthik@demo.upi' },
  { name: 'Arun', aliases: [], upi_id: 'arun@demo.upi' },
  { name: 'Priya', aliases: [], upi_id: 'priya@demo.upi' },
];

describe('normalise & numberWords', () => {
  it('converts Devanagari, Tamil digits, commas, and k suffix', () => {
    expect(normalise('₹२,४०० and ௨௪௦௦ and 2k and 1.5k')).toBe('2400 and 2400 and 2000 and 1500');
  });

  it('converts Hindi & Tamil number words', () => {
    expect(convertNumberWords('dedh sau')).toBe('150');
    expect(convertNumberWords('dhai sau')).toBe('250');
    expect(convertNumberWords('sava do sau')).toBe('225');
    expect(convertNumberWords('paune do sau')).toBe('175');
    expect(convertNumberWords('sade teen sau')).toBe('350');
    expect(convertNumberWords('dedh hazaar')).toBe('1500');
    expect(convertNumberWords('dhai hazaar')).toBe('2500');
    expect(convertNumberWords('aayiram')).toBe('1000');
    expect(convertNumberWords('irunooru')).toBe('200');
    expect(convertNumberWords('munnooru')).toBe('300');
  });
});

describe('required parse tests', () => {
  it('1. Tanglish multi-payer with exclusion', () => {
    const res = parse(
      'Dinner Rs 2,400 aachu, naan 1,500 kuduthen, Machi 900, Arun-a vittutu split pannu',
      GOA_MEMBERS,
    );
    expect(res.intent).toBe('add_expense');
    expect(res.total_paise).toBe(240000);
    expect(res.payers).toEqual([
      { member: 'You', amount_paise: 150000 },
      { member: 'Karthik', amount_paise: 90000 },
    ]);
    expect(res.exclusions).toEqual(['Arun']);
    expect(res.split.type).toBe('equal');
  });

  it('2. Hinglish multi-payer with exclusion', () => {
    const res = parse(
      'Dinner 2400 hua, maine 1500 diye, Karthik ne 900, Arun ko chhod ke barabar baant do',
      GOA_MEMBERS,
    );
    expect(res.intent).toBe('add_expense');
    expect(res.total_paise).toBe(240000);
    expect(res.payers).toEqual([
      { member: 'You', amount_paise: 150000 },
      { member: 'Karthik', amount_paise: 90000 },
    ]);
    expect(res.exclusions).toEqual(['Arun']);
    expect(res.split.type).toBe('equal');
  });

  it('3. Cab 840, Priya and me, equal', () => {
    const res = parse('Cab 840, Priya and me, equal', GOA_MEMBERS);
    expect(res.intent).toBe('add_expense');
    expect(res.total_paise).toBe(84000);
    expect(res.payers).toEqual([{ member: 'You', amount_paise: 84000 }]);
    expect(res.participants).toContain('Priya');
    expect(res.participants).toContain('You');
    expect(res.split.type).toBe('equal');
  });

  it('4. Personal multiple expenses: Auto 120, tea 20', () => {
    const res = parse('Auto 120, tea 20', GOA_MEMBERS, 'You', true);
    expect(res.intent).toBe('personal_expense');
    expect(res.expenses).toHaveLength(2);
    expect(res.expenses?.[0]).toMatchObject({
      description: 'auto',
      total_paise: 12000,
      category: 'Transport',
    });
    expect(res.expenses?.[1]).toMatchObject({
      description: 'tea',
      total_paise: 2000,
      category: 'Food',
    });
  });

  it('5. Ratio split: Hotel 6000, split in ratio 2 1 1 between me Karthik Priya', () => {
    const res = parse(
      'Hotel 6000, split in ratio 2 1 1 between me Karthik Priya',
      GOA_MEMBERS,
    );
    expect(res.intent).toBe('add_expense');
    expect(res.total_paise).toBe(600000);
    expect(res.split).toEqual({
      type: 'shares',
      values: { You: 2, Karthik: 1, Priya: 1 },
    });
  });

  it('6. Complex multi-clause fractional share with fuzzy exclusion', () => {
    const res = parse(
      'hotel stay expenditure was 2000 and then dont split for karthink, split among the rest of us, I paid and priya takes 3/4th of the share and the remainig is split equally among us',
      GOA_MEMBERS,
    );
    expect(res.intent).toBe('add_expense');
    expect(res.total_paise).toBe(200000);
    expect(res.payers).toEqual([{ member: 'You', amount_paise: 200000 }]);
    expect(res.exclusions).toEqual(['Karthik']);
    expect(res.split).toEqual({
      type: 'exact',
      values: { Priya: 150000, You: 25000, Arun: 25000 },
    });
  });
});

describe('Acceptance 1: end-to-end Tanglish utterance to transfers', () => {
  it('computes Arun 0, others 800, You +700, Karthik +100, Priya -800, transfers Priya->You 700 & Priya->Karthik 100', () => {
    const res = parse(
      'Dinner Rs 2,400 aachu, naan 1,500 kuduthen, Machi 900, Arun-a vittutu split pannu',
      GOA_MEMBERS,
    );

    const allNames = GOA_MEMBERS.map((m) => m.name);
    const participants = res.participants === 'all' ? allNames : res.participants;
    const shares = computeShares(res.total_paise, participants, res.split, res.exclusions);

    expect(shares['Arun']).toBeUndefined();
    expect(shares['You']).toBe(80000);
    expect(shares['Karthik']).toBe(80000);
    expect(shares['Priya']).toBe(80000);

    const event: ExpenseEvent = {
      id: 'exp-1',
      type: 'add_expense',
      timestamp: Date.now(),
      description: res.description,
      total_paise: res.total_paise,
      payers: res.payers,
      participants: Object.keys(shares),
      split: res.split,
      shares,
      group_id: 'goa-trip',
    };

    const balances = computeBalances([event]);
    expect(balances['You']).toBe(70000);
    expect(balances['Karthik']).toBe(10000);
    expect(balances['Priya']).toBe(-80000);

    const transfers = simplifyDebts(balances);
    expect(transfers).toEqual([
      { from: 'Priya', to: 'You', amount_paise: 70000 },
      { from: 'Priya', to: 'Karthik', amount_paise: 10000 },
    ]);
  });
});
