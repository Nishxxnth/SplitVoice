import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  VoiceRecognizer,
  type SpeechRecognitionLike,
  type SpeechRecognitionEventLike,
  parseUtterance,
  t,
  formatAmountForSpeech,
} from '../src/voice/index';
import {
  createGroup,
  renameGroup,
  deleteGroup,
  addMemberToGroup,
  removeMemberFromGroup,
  renamePerson,
  learnAlias,
  getGroupMembers,
  validateReceipt,
  allocateReceipt,
  resolveSplitProgram,
  formatInterpretation,
  upsertContact,
  createGroupFromContacts,
  recordVendorCharge,
  recordVendorPayment,
  matchVendorInText,
  resolveContacts,
  calculate,
  validate,
} from '../src/engine/index';
import { parse } from '../src/parser/index';
import type { Contact, Group, Mention, Person, PersonalExpense, Receipt, VendorTab } from '../src/types';

// ====== Milestone 1: VoiceRecognizer state machine ======
describe('Milestone 1: VoiceRecognizer continuous mic', () => {
  let instances: MockRec[] = [];

  class MockRec implements SpeechRecognitionLike {
    lang = 'en-IN';
    interimResults = false;
    maxAlternatives = 1;
    continuous = false;
    onstart: (() => void) | null = null;
    onspeechstart: (() => void) | null = null;
    onresult: ((event: SpeechRecognitionEventLike) => void) | null = null;
    onerror: ((event: { error: string }) => void) | null = null;
    onend: (() => void) | null = null;
    started = false;
    stopped = false;
    constructor() {
      instances.push(this);
    }
    start() {
      this.started = true;
    }
    stop() {
      this.stopped = true;
      this.onend?.();
    }
    abort() {
      this.onend?.();
    }
  }

  beforeEach(() => {
    instances = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('restarts on onend while listening, and does NOT restart after stop()', () => {
    const rec = new VoiceRecognizer(() => MockRec);
    const updates: Array<[string, string]> = [];

    rec.start('en-IN', {
      onTranscriptUpdate: (f, i) => updates.push([f, i]),
      onError: () => {},
    });

    expect(instances).toHaveLength(1);
    expect(rec.isListening).toBe(true);

    // Simulate Chrome ending after pause -> should restart in 150ms
    instances[0].onend?.();
    vi.advanceTimersByTime(200);
    expect(instances).toHaveLength(2);

    // Non-fatal no-speech error -> onend -> restarts
    instances[1].onerror?.({ error: 'no-speech' });
    instances[1].onend?.();
    vi.advanceTimersByTime(200);
    expect(instances).toHaveLength(3);

    // User taps Stop -> no restart
    rec.stop();
    expect(rec.isListening).toBe(false);
    vi.advanceTimersByTime(300);
    expect(instances).toHaveLength(3);
  });

  it('dedupes identical consecutive final segments', () => {
    const rec = new VoiceRecognizer(() => MockRec);
    let latestFinal = '';
    rec.start('en-IN', {
      onTranscriptUpdate: (f) => {
        latestFinal = f;
      },
      onError: () => {},
    });

    instances[0].onresult?.({
      resultIndex: 0,
      results: {
        length: 2,
        0: { isFinal: true, length: 1, 0: { transcript: 'Dinner 500', confidence: 0.9 } },
        1: { isFinal: true, length: 1, 0: { transcript: 'Dinner 500', confidence: 0.9 } },
      },
    });

    expect(latestFinal).toBe('Dinner 500');
  });

  it('stops on not-allowed and network errors', () => {
    const rec = new VoiceRecognizer(() => MockRec);
    const errors: string[] = [];
    rec.start('en-IN', {
      onTranscriptUpdate: () => {},
      onError: (code) => errors.push(code),
    });

    instances[0].onerror?.({ error: 'not-allowed' });
    expect(rec.isListening).toBe(false);
    expect(errors).toEqual(['mic_denied']);
  });
});

// ====== Milestone 2: Dynamic Groups, People & Alias Learning ======
describe('Milestone 2: Dynamic groups, people, unknown names & alias learning', () => {
  it('supports full group & person CRUD and alias learning', () => {
    let people: Person[] = [];
    let groups: Group[] = [];

    const created = createGroup('Ooty', ['Ravi', 'Meena', 'Priya'], 'You', people, groups);
    people = created.people;
    groups = created.groups;
    expect(groups).toHaveLength(1);
    expect(getGroupMembers(groups[0], people).map((m) => m.name)).toEqual([
      'You',
      'Ravi',
      'Meena',
      'Priya',
    ]);

    groups = renameGroup(groups[0].id, 'Ooty Trip', groups);
    expect(groups[0].name).toBe('Ooty Trip');

    const added = addMemberToGroup(groups[0].id, 'Karthik', people, groups);
    people = added.people;
    groups = added.groups;
    expect(getGroupMembers(groups[0], people)).toHaveLength(5);

    people = learnAlias(added.added.id, 'Machi', people);
    const karthikMember = getGroupMembers(groups[0], people).find((m) => m.name === 'Karthik');
    expect(karthikMember?.aliases).toContain('Machi');

    people = renamePerson(added.added.id, 'Karthik R', people);
    expect(getGroupMembers(groups[0], people).some((m) => m.name === 'Karthik R')).toBe(true);

    groups = removeMemberFromGroup(groups[0].id, added.added.id, groups);
    expect(getGroupMembers(groups[0], people)).toHaveLength(4);

    groups = deleteGroup(groups[0].id, groups);
    expect(groups).toHaveLength(0);
  });

  it('detects unknown names and parses group voice commands', () => {
    const members = [{ name: 'You', aliases: [], upi_id: 'you@demo.upi' }];
    const res = parse('Lunch 500 with Ravi', members);
    expect(res.unknown_names).toContain('Ravi');

    const cmd1 = parse('create group Ooty trip with Ravi, Meena and Priya', members);
    expect(cmd1.intent).toBe('create_group');
    expect(cmd1.group_name).toBe('Ooty trip');
    expect(cmd1.member_names).toEqual(['Ravi', 'Meena', 'Priya']);

    const cmd2 = parse('who is in this group', members);
    expect(cmd2.intent).toBe('list_members');
  });
});

// ====== Milestone 3: Personal Categories & Mocked LLM Fallback ======
describe('Milestone 3: Personal categories & mocked LLM', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses personal entries with real descriptions and fixed categories', () => {
    const members = [{ name: 'You', aliases: [], upi_id: 'you@demo.upi' }];
    const res = parse('auto 120, tea 20, rent 8000', members, 'You', true);
    expect(res.intent).toBe('personal_expense');
    expect(res.entries).toHaveLength(3);
    expect(res.entries?.[0]).toMatchObject({ description: 'Auto', category: 'Transport', amount_paise: 12000 });
    expect(res.entries?.[1]).toMatchObject({ description: 'Tea', category: 'Food', amount_paise: 2000 });
    expect(res.entries?.[2]).toMatchObject({ description: 'Rent', category: 'Rent', amount_paise: 800000 });

    const petrol = parse('petrol 500', members, 'You', true);
    expect(petrol.description).toBe('Petrol');
    expect(petrol.category).toBe('Transport');
    expect(petrol.total_paise).toBe(50000);
  });

  it('uses mocked LLM when configured and falls back to rules on 501 or invalid response', async () => {
    const members = [{ name: 'You', aliases: [], upi_id: 'you@demo.upi' }];

    // Valid LLM response
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          intent: 'personal_expense',
          entries: [
            { description: 'Auto', category: 'Transport', total_rupees: 120, payers: [], participants: ['You'], exclusions: [], split_rules: [] },
            { description: 'Tea', category: 'Food', total_rupees: 20, payers: [], participants: ['You'], exclusions: [], split_rules: [] },
          ],
          confidence: 0.95,
          ambiguities: [],
        }),
      }),
    );

    const llmRes = await parseUtterance('auto 120, tea 20', members, 'en-IN', true, true);
    expect(llmRes.source).toBe('llm');
    expect(llmRes.result.total_paise).toBe(14000);

    // 501 key not set -> falls back to rules
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 501 }),
    );
    const fallbackRes = await parseUtterance('petrol 500', members, 'en-IN', true, true);
    expect(fallbackRes.source).toBe('rules');
    expect(fallbackRes.result.total_paise).toBe(50000);
  });
});

// ====== Milestone 4: Receipt tolerance & extras ======
describe('Milestone 4: Receipt checksum tolerance & extras', () => {
  it('validates within ₹1 tolerance and flags larger mismatch', () => {
    const r: Receipt = {
      items: [{ name: 'Dosa', amount_paise: 10000, quantity: 1 }],
      taxes: [{ name: 'GST', rate_percent: 5, amount_paise: 500 }],
      service_charge_paise: 1000,
      tip_paise: 500,
      discount_paise: 200,
      total_paise: 11850, // computed = 11800, diff = 50p <= 100p
    };
    expect(validateReceipt(r).valid).toBe(true);

    const bad: Receipt = { ...r, total_paise: 15000 };
    expect(validateReceipt(bad).valid).toBe(false);

    const exactR: Receipt = { ...r, total_paise: 11800 };
    const alloc = allocateReceipt(exactR, ['You', 'Ravi']);
    expect(alloc.You + alloc.Ravi).toBe(11800);
  });
});

// ====== Milestone 5: i18n templates ======
describe('Milestone 5: i18n spoken templates', () => {
  it('formats en, ta, and hi templates and currency speech', () => {
    expect(formatAmountForSpeech(240000, 'en')).toBe('2400 rupees');
    expect(formatAmountForSpeech(240000, 'ta')).toContain('2400');
    expect(formatAmountForSpeech(240000, 'hi')).toContain('2400');
    expect(t('ta-IN', 'did_not_catch')()).toContain('புரியவில்லை');
    expect(t('hi-IN', 'did_not_catch')()).toContain('समझ नहीं आया');
  });
});

// ====== Ambiguity checks & Default Payer Rule ======
describe('Ambiguity checks & SplitProgram resolver', () => {
  it('triggers "Is Arun also sharing?" when explicit subset omits payer, and defaults payer in', () => {
    const resolved = resolveSplitProgram(
      {
        description: 'Hotel',
        category: 'Travel',
        total_rupees: 2000,
        payers: [{ member: 'Arun', amount_rupees: 'all' }],
        participants: ['You', 'Priya'],
        exclusions: ['Karthik'],
        split_rules: [{ type: 'equal_rest' }],
        ambiguities: [],
        confidence: 0.95,
      },
      ['You', 'Karthik', 'Arun', 'Priya'],
    );

    expect(resolved.ok).toBe(true);
    expect(resolved.clarifications.some((c) => c.question === 'Is Arun also sharing?')).toBe(true);
    expect(resolved.participants).toContain('Arun');
    expect(resolved.shares.You + resolved.shares.Priya + resolved.shares.Arun).toBe(200000);
  });

  it('rejects over-allocated rules and formats interpretations in ta/hi/en', () => {
    const bad = resolveSplitProgram(
      {
        description: 'Dinner',
        category: 'Food',
        total_rupees: 1000,
        payers: [{ member: 'You', amount_rupees: 'all' }],
        participants: ['You', 'Priya'],
        exclusions: [],
        split_rules: [
          { type: 'exact', member: 'You', value: 700 },
          { type: 'exact', member: 'Priya', value: 500 },
        ],
        ambiguities: [],
        confidence: 0.95,
      },
      ['You', 'Priya'],
    );
    expect(bad.ok).toBe(false);
    expect(bad.clarifications.some((c) => c.type === 'allocation')).toBe(true);

    expect(formatInterpretation(200000, { You: 100000, Priya: 100000 }, ['Karthik'], 'ta-IN')).toContain('விலக்கப்பட்டது');
    expect(formatInterpretation(200000, { You: 100000, Priya: 100000 }, ['Karthik'], 'hi-IN')).toContain('शामिल नहीं');
  });
});

// ====== Contacts, Vendor Tabs, Multi-STT & Quantity/Fractional Receipt ======
describe('Contacts & Voice Group Creation', () => {
  it('creates a group by voice pulling from saved Contacts and auto-adding missing ones', () => {
    let contacts: Contact[] = [];
    contacts = upsertContact({ name: 'Varun', aliases: ['Varu'], role: 'person' }, contacts).contacts;
    contacts = upsertContact({ name: 'Manish', aliases: [], role: 'person' }, contacts).contacts;

    const cmd = parse('Create a ledger for Goa and add Varun, Manish, Saswath, Rohit', []);
    expect(cmd.intent).toBe('create_group');
    expect(cmd.group_name).toBe('Goa');
    expect(cmd.member_names).toEqual(['Varun', 'Manish', 'Saswath', 'Rohit']);

    const res = createGroupFromContacts(
      cmd.group_name!,
      cmd.member_names!,
      'You',
      contacts,
      [],
      [],
    );
    expect(res.group.name).toBe('Goa');
    expect(res.addedToContacts).toEqual(['Saswath', 'Rohit']);
    expect(res.contacts.map((c) => c.name)).toEqual(['Varun', 'Manish', 'Saswath', 'Rohit']);
    expect(getGroupMembers(res.group, res.people).map((m) => m.name)).toEqual([
      'You',
      'Varun',
      'Manish',
      'Saswath',
      'Rohit',
    ]);
  });
});

describe('Personal Ledger Milkman Running Tabs', () => {
  it('accumulates 3 daily entries and applies partial payment without duplicating personal expense', () => {
    let tabs: VendorTab[] = [];
    let personal: PersonalExpense[] = [];
    const contacts: Contact[] = [
      { id: 'c-milk', name: 'Milkman', aliases: ['Paal kaaran'], role: 'vendor' },
    ];

    const m1 = matchVendorInText('Milkman 60 rupees', contacts);
    expect(m1?.vendorName).toBe('Milkman');

    const r1 = recordVendorCharge('Milkman', 'c-milk', 'Milkman', 6000, 'Groceries', tabs, personal);
    const r2 = recordVendorCharge('Milkman', 'c-milk', 'Paal kaaran', 5000, 'Groceries', r1.tabs, r1.personalExpenses);
    const r3 = recordVendorCharge('Milkman', 'c-milk', 'Milkman', 6000, 'Groceries', r2.tabs, r2.personalExpenses);

    expect(r3.personalExpenses).toHaveLength(3);
    expect(r3.tabs[0].balance_paise).toBe(17000);

    const payCmd = parse('Paid milkman 100', [], 'You', true);
    expect(payCmd.intent).toBe('pay_vendor');
    expect(payCmd.paid_amount_paise).toBe(10000);

    const paid = recordVendorPayment('milkman', payCmd.paid_amount_paise, r3.tabs);
    expect(paid).not.toBeNull();
    expect(paid!.tabs[0].balance_paise).toBe(7000);
    // Personal expenses count stays 3 (no duplicate expense on payment)
    expect(r3.personalExpenses).toHaveLength(3);
  });
});

describe('Quantity + Fractional Receipt Splitting', () => {
  it('allocates 6 chapatis (2 You, 3 Varun, 1 remaining split) + Paneer Tikka 50/50 Manish & Rohit + 5% GST', () => {
    const members = ['You', 'Varun', 'Manish', 'Rohit'];
    const receipt: Receipt = {
      items: [
        {
          id: 'chapati',
          name: 'Chapati',
          amount_paise: 18000,
          quantity: 6,
          qty: 6,
          unit_price_paise: 3000,
          line_total_paise: 18000,
          assignment_mode: 'units',
          unit_assignments: { You: 2, Varun: 3 },
        },
        {
          id: 'paneer',
          name: 'Paneer Tikka',
          amount_paise: 36000,
          quantity: 1,
          qty: 1,
          unit_price_paise: 36000,
          line_total_paise: 36000,
          assignment_mode: 'shares',
          share_weights: { Manish: 1, Rohit: 1 },
        },
      ],
      taxes: [{ name: 'GST', rate_percent: 5, amount_paise: 2700 }],
      total_paise: 56700,
    };

    expect(validateReceipt(receipt).valid).toBe(true);
    const shares = allocateReceipt(receipt, members);

    // Exact sum invariant
    const totalAllocated = Object.values(shares).reduce((a, b) => a + b, 0);
    expect(totalAllocated).toBe(56700);

    // Unassigned members (Manish, Rohit) split the remaining 1 chapati (₹15 each):
    // You = 2 chapatis (60) + 5% GST (3.00) = 63.00 (6300p)
    // Varun = 3 chapatis (90) + 5% GST (4.50) = 94.50 (9450p)
    // Manish = 0.5 chapati (15) + 180 paneer = 195 + 5% GST (9.75) = 204.75 (20475p)
    // Rohit = 0.5 chapati (15) + 180 paneer = 195 + 5% GST (9.75) = 204.75 (20475p)
    expect(shares).toEqual({
      You: 6300,
      Varun: 9450,
      Manish: 20475,
      Rohit: 20475,
    });
  });
});

describe('Multi-STT Stage A Reconciliation (mocked)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reconciles noisy Tamil STT output into cleaned transcript & SplitProgram', async () => {
    const members = [
      { name: 'You', aliases: [], upi_id: 'you@demo.upi' },
      { name: 'Arun', aliases: [], upi_id: 'arun@demo.upi' },
      { name: 'Karthik', aliases: ['Machi'], upi_id: 'karthik@demo.upi' },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          intent: 'add_expense',
          cleaned_transcript: 'அருண் 1000 rupees pay பண்ணான், கார்த்திக் skip',
          english_restatement: 'Arun paid 1000 rupees, exclude Karthik, split equally',
          entries: [
            {
              description: 'Expense',
              category: 'Other',
              total_rupees: 1000,
              payers: [{ member: 'Arun', amount_rupees: 'all' }],
              participants: ['You', 'Arun'],
              exclusions: ['Karthik'],
              split_rules: [{ type: 'equal_rest' }],
              ambiguities: [],
              confidence: 0.94,
            },
          ],
          confidence: 0.94,
          ambiguities: [],
        }),
      }),
    );

    const res = await parseUtterance(
      'அருண் 1000 ரூபா பே பண்ணான் கார்த்திக் ஸ்லிப்',
      members,
      'ta-IN',
      false,
      true,
    );
    expect(res.source).toBe('llm');
    expect(res.result.cleaned_transcript).toContain('skip');
    expect(res.result.payers).toEqual([{ member: 'Arun', amount_paise: 100000 }]);
    expect(res.result.exclusions).toEqual(['Karthik']);
  });
});

describe('Output Contract: resolveContacts -> calculate -> validate', () => {
  const members = [
    { id: 'p-you', name: 'You', aliases: [] },
    { id: 'p-karthik', name: 'Karthik', aliases: ['Machi', 'Kartik'] },
    { id: 'p-arun', name: 'Arun', aliases: [] },
    { id: 'p-priya', name: 'Priya', aliases: [] },
  ];
  const memberNames = members.map((m) => m.name);

  it('hotel example: total 200000, You paid, Karthik excluded, Priya 150000, You 25000, Arun 25000', () => {
    const mentions: Mention[] = [
      { spoken: 'I', role: 'payer', amount_rupees: 2000 },
      { spoken: 'karthink', role: 'excluded' },
      { spoken: 'Priya', role: 'share_holder', fraction: 0.75 },
      { spoken: 'rest of us', role: 'rest' },
    ];

    const resolutions = resolveContacts(mentions, members, 'You');
    expect(resolutions[0]).toMatchObject({ contactName: 'You', status: 'matched' });
    expect(resolutions[1]).toMatchObject({ contactName: 'Karthik', status: 'matched' });
    expect(resolutions[2]).toMatchObject({ contactName: 'Priya', status: 'matched' });
    expect(resolutions[3]).toMatchObject({ status: 'not_person' });

    const record = validate(
      calculate(
        {
          description: 'Hotel stay',
          category: 'Travel',
          total_rupees: 2000,
          mentions,
          resolutions,
          source: 'llm',
          language: 'en-IN',
        },
        memberNames,
        'You',
      ),
      memberNames,
    );

    expect(record.status).toBe('confirmed');
    expect(record.total_paise).toBe(200000);
    expect(record.paid).toEqual([{ contact: 'You', paise: 200000 }]);
    expect(record.excluded).toEqual(['Karthik']);
    expect(record.shares).toEqual([
      { contact: 'You', paise: 25000 },
      { contact: 'Arun', paise: 25000 },
      { contact: 'Priya', paise: 150000 },
    ]);
    expect(Object.values(record.net).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('ambiguous "Arun pays, Karthik excluded, equal among the rest" flags clarification & keeps draft', () => {
    const mentions: Mention[] = [
      { spoken: 'அருண்', role: 'payer', amount_rupees: 2000 },
      { spoken: 'கார்த்திக்', role: 'excluded' },
      { spoken: 'rest', role: 'rest' },
    ];

    const resolutions = resolveContacts(mentions, members, 'You');
    expect(resolutions[0]).toMatchObject({ contactName: 'Arun', status: 'matched' });
    expect(resolutions[1]).toMatchObject({ contactName: 'Karthik', status: 'matched' });

    const record = validate(
      calculate(
        {
          description: 'Expense',
          category: 'Other',
          total_rupees: 2000,
          mentions,
          resolutions,
          source: 'llm',
          language: 'ta-IN',
        },
        memberNames,
        'You',
      ),
      memberNames,
    );

    expect(record.status).toBe('draft');
    expect(record.needs_clarification).toContain('Is Arun also sharing?');
    expect(record.excluded).toEqual(['Karthik']);
    expect(record.shares.reduce((s, x) => s + x.paise, 0)).toBe(200000);
    expect(Object.values(record.net).reduce((a, b) => a + b, 0)).toBe(0);
  });
});
