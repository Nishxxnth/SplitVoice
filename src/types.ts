// ====== Split Types ======
export type SplitType = 'equal' | 'exact' | 'percent' | 'shares';

export interface Split {
  type: SplitType;
  values?: Record<string, number>;
}

export interface Payer {
  member: string;
  amount_paise: number;
}

// ====== Categories ======
export const EXPENSE_CATEGORIES = [
  'Food',
  'Transport',
  'Groceries',
  'Rent',
  'Bills',
  'Shopping',
  'Health',
  'Entertainment',
  'Travel',
  'Education',
  'Other',
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

// ====== Intent Types ======
export type Intent =
  | 'add_expense'
  | 'personal_expense'
  | 'undo'
  | 'edit_share'
  | 'explain'
  | 'who_to_pay'
  | 'show_balances'
  | 'mark_paid'
  | 'confirm'
  | 'reject'
  | 'create_group'
  | 'add_member'
  | 'remove_member'
  | 'switch_group'
  | 'list_members'
  | 'add_contact'
  | 'pay_vendor'
  | 'unknown';

export type SplitRuleType = 'fraction' | 'percent' | 'exact' | 'shares' | 'equal_rest';

export interface SplitRule {
  type: SplitRuleType;
  member?: string;
  members?: string[];
  value?: number;
}

export interface SplitProgramPayer {
  member: string;
  amount_rupees: number | 'all';
}

export interface SplitProgramEntry {
  description: string;
  category: ExpenseCategory;
  total_rupees: number;
  payers: SplitProgramPayer[];
  participants: string[];
  exclusions: string[];
  split_rules: SplitRule[];
  ambiguities: string[];
  confidence: number;
}

export interface ParsedEntry {
  description: string;
  category: ExpenseCategory;
  amount_paise: number;
  payers: Payer[];
  participants: string[] | 'all';
  exclusions: string[];
  split: Split;
  split_rules?: SplitRule[];
  interpretation?: string;
  ambiguities?: string[];
}

// ====== Parse Result ======
export interface ParseResult {
  intent: Intent;
  total_paise: number;
  description: string;
  category?: ExpenseCategory;
  payers: Payer[];
  participants: string[] | 'all';
  exclusions: string[];
  split: Split;
  confidence: number;
  raw_transcript?: string;
  entries?: ParsedEntry[];
  ambiguities?: string[];
  unknown_names?: string[];
  interpretation?: string;
  cleaned_transcript?: string;
  english_restatement?: string;
  // For edit_share intent
  edit_member?: string;
  edit_amount_paise?: number;
  // For explain intent
  explain_member?: string;
  // For mark_paid intent
  paid_by?: string;
  paid_to?: string;
  paid_amount_paise?: number;
  // For group management intents
  group_name?: string;
  member_names?: string[];
  // For contact & vendor intents
  contact_name?: string;
  contact_role?: 'person' | 'vendor';
  vendor_name?: string;
  // Legacy / multiple personal expenses
  expenses?: Array<{
    description: string;
    total_paise: number;
    category?: string;
  }>;
}

// ====== People & Dynamic Groups ======
export interface Person {
  id: string;
  name: string;
  aliases: string[];
  upi_id?: string;
}

export interface GroupMember {
  name: string;
  aliases: string[];
  upi_id: string;
}

export interface Group {
  id: string;
  name: string;
  memberIds: string[];
  createdAt: number;
}

// ====== Event Types ======
export interface ReceiptItemBreakdown {
  name: string;
  amount_paise: number;
  assigned_to: string[];
}

export interface ExpenseEvent {
  id: string;
  type: 'add_expense';
  timestamp: number;
  description: string;
  category?: ExpenseCategory;
  total_paise: number;
  payers: Payer[];
  participants: string[];
  split: Split;
  shares: Record<string, number>;
  group_id: string;
  groupId?: string;
  source?: 'voice' | 'receipt' | 'manual';
  receipt_items?: ReceiptItemBreakdown[];
}

export interface UndoEvent {
  id: string;
  type: 'undo';
  timestamp: number;
  undone_event_id: string;
  compensating: ExpenseEvent;
  group_id: string;
  groupId?: string;
}

export interface SettlementEvent {
  id: string;
  type: 'settlement';
  timestamp: number;
  from: string;
  to: string;
  amount_paise: number;
  group_id: string;
  groupId?: string;
}

export type AppEvent = ExpenseEvent | UndoEvent | SettlementEvent;

// ====== Contacts & Profile ======
export interface UserProfile {
  name: string;
  upiId?: string;
}

export interface Contact {
  id: string;
  name: string;
  aliases: string[];
  upiId?: string;
  role: 'person' | 'vendor';
}

// ====== Vendor Running Tabs ======
export interface VendorHistoryItem {
  id: string;
  timestamp: number;
  type: 'charge' | 'payment';
  description: string;
  amount_paise: number;
}

export interface VendorTab {
  vendorId: string;
  vendorName: string;
  balance_paise: number;
  history: VendorHistoryItem[];
}

// ====== Receipt ======
export type ReceiptAssignmentMode = 'equal' | 'units' | 'shares';

export interface ReceiptItem {
  id?: string;
  name: string;
  amount_paise: number;
  quantity: number;
  qty?: number;
  unit_price_paise?: number;
  line_total_paise?: number;
  assigned_to?: string[];
  assignment_mode?: ReceiptAssignmentMode;
  unit_assignments?: Record<string, number>;
  share_weights?: Record<string, number>;
}

export interface ReceiptTax {
  name: string;
  rate_percent: number;
  amount_paise: number;
}

export interface Receipt {
  merchant?: string;
  date?: string;
  items: ReceiptItem[];
  taxes: ReceiptTax[];
  service_charge_paise?: number;
  tip_paise?: number;
  discount_paise?: number;
  total_paise: number;
  warnings?: string[];
}

// ====== Personal ======
export interface PersonalExpense {
  id: string;
  timestamp: number;
  description: string;
  amount_paise: number;
  category: ExpenseCategory | string;
}

// ====== Transfer ======
export interface Transfer {
  from: string;
  to: string;
  amount_paise: number;
}

// ====== Output Contract (Mention -> Resolution -> ExpenseRecord) ======
export type MentionRole = 'payer' | 'participant' | 'excluded' | 'share_holder' | 'all' | 'rest';

export interface Mention {
  spoken: string;
  role: MentionRole;
  amount_rupees?: number;
  fraction?: number;
  percent?: number;
  shares?: number;
}

export type ResolutionStatus = 'matched' | 'ambiguous' | 'unknown' | 'not_person';

export interface Resolution {
  spoken: string;
  contactId: string | null;
  contactName: string | null;
  status: ResolutionStatus;
  candidates: string[];
  confidence: number;
}

export interface ExpenseRecord {
  description: string;
  category: ExpenseCategory;
  total_paise: number;
  paid: Array<{ contact: string; paise: number }>;
  shares: Array<{ contact: string; paise: number }>;
  excluded: string[];
  split_rules: SplitRule[];
  net: Record<string, number>;
  source: 'llm' | 'rules' | 'receipt' | 'manual';
  language: Language | string;
  status: 'draft' | 'confirmed';
  needs_clarification: string[];
}

// ====== Dialogue ======
export type DialogueState = 'idle' | 'listening' | 'parsing' | 'confirming' | 'saved';

// ====== Language ======
export type Language = 'auto' | 'ta-IN' | 'hi-IN' | 'en-IN';
