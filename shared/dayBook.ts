/**
 * Daily Ledger: named money accounts (cash wallets and bank accounts), the
 * postings every money movement writes to them, and the daily close.
 */

export type MoneyAccountKind = 'cash' | 'bank'

export type MoneyDirection = 'in' | 'out'

/** What a posting was for. Server-written categories come from counter actions. */
export type MoneyCategory =
  | 'adagu_loan'
  | 'adagu_topup'
  | 'adagu_renewal_loan'
  | 'adagu_collection'
  | 'adagu_auction_sale'
  | 'adagu_auction_surplus'
  | 'gs_collection'
  | 'gs_reversal'
  | 'gs_refund'
  | 'gs_payout'
  | 'due_collection'
  | 'expense'
  | 'other_income'
  | 'owner_in'
  | 'owner_out'
  | 'transfer_in'
  | 'transfer_out'
  | 'cash_adjustment'

/** Entries a person types on the Daily Ledger screen. */
export type ManualMoneyKind = 'expense' | 'other_income' | 'owner_in' | 'owner_out' | 'transfer'

export const MANUAL_MONEY_KINDS: ManualMoneyKind[] = [
  'expense',
  'other_income',
  'owner_in',
  'owner_out',
  'transfer',
]

export const MANUAL_MONEY_KIND_LABELS: Record<ManualMoneyKind, string> = {
  expense: 'Expense',
  other_income: 'Other income',
  owner_in: 'Owner cash in',
  owner_out: 'Owner take-out',
  transfer: 'Transfer between accounts',
}

export const MONEY_CATEGORY_LABELS: Record<MoneyCategory, string> = {
  adagu_loan: 'Adagu loans paid',
  adagu_topup: 'Adagu extra loans paid',
  adagu_renewal_loan: 'Renewal extra paid',
  adagu_collection: 'Adagu collections',
  adagu_auction_sale: 'Auction sales',
  adagu_auction_surplus: 'Auction surplus paid',
  gs_collection: 'Gold Savings collections',
  gs_reversal: 'Gold Savings reversals',
  gs_refund: 'Gold Savings refunds',
  gs_payout: 'Gold Savings payouts',
  due_collection: 'Dues collected',
  expense: 'Expenses',
  other_income: 'Other income',
  owner_in: 'Owner cash in',
  owner_out: 'Owner take-out',
  transfer_in: 'Transfers in',
  transfer_out: 'Transfers out',
  cash_adjustment: 'Cash short / excess',
}

/** Common expense heads offered before the shop has typed its own. */
export const DEFAULT_EXPENSE_HEADS = [
  'Tea & snacks',
  'Salary',
  'Rent',
  'Electricity',
  'Stationery',
  'Transport',
  'Repairs',
  'Bank charges',
  'Other',
]

export interface MoneyAccount {
  id: number
  name: string
  kind: MoneyAccountKind
  bankName: string
  accountNumber: string
  ifsc: string
  openingBalance: number
  isDefault: boolean
  isActive: boolean
  sortOrder: number
}

/** What a counter window needs to offer an account picker. */
export interface MoneyAccountOption {
  id: number
  name: string
  kind: MoneyAccountKind
  isDefault: boolean
}

export interface MoneyAccountOptions {
  /** True once an admin has set the Daily Ledger up. Pickers are required then. */
  setupDone: boolean
  accounts: MoneyAccountOption[]
}

export interface MoneyEntry {
  id: number
  entryDate: string
  accountId: number
  accountName: string
  accountKind: MoneyAccountKind
  direction: MoneyDirection
  amount: number
  category: MoneyCategory
  sourceType: string
  sourceId: number | null
  transferGroup: string | null
  mode: string
  reference: string
  description: string
  head: string
  note: string
  clearedDate: string | null
  createdByName: string
  createdAt: string
  /** Set when a typed entry was corrected after it was saved. */
  editedByName: string
  editedAt: string | null
  /** Only manual entries on an open day can be changed or deleted from the Daily Ledger. */
  deletable: boolean
}

/** The manual entry type a typed posting was saved as. */
export function manualKindOf(category: MoneyCategory): ManualMoneyKind | null {
  switch (category) {
    case 'expense':
    case 'other_income':
    case 'owner_in':
    case 'owner_out':
      return category
    case 'transfer_in':
    case 'transfer_out':
      return 'transfer'
    default:
      return null
  }
}

export interface DayBookAccountLine {
  accountId: number
  name: string
  kind: MoneyAccountKind
  opening: number
  moneyIn: number
  moneyOut: number
  closing: number
  /** Set on a closed day for cash wallets. */
  counted: number | null
  difference: number | null
}

export interface DayBookCategoryLine {
  category: MoneyCategory
  label: string
  amount: number
  count: number
}

export interface DayBookModeLine {
  mode: string
  moneyIn: number
  moneyOut: number
}

export type DayBookDayStatus = 'open' | 'closed' | 'reopened'

export interface DayBookDay {
  date: string
  startDate: string | null
  setupDone: boolean
  beforeStart: boolean
  status: DayBookDayStatus
  note: string
  closedByName: string
  closedAt: string | null
  reopenedByName: string
  reopenedAt: string | null
  reopenReason: string
  accounts: DayBookAccountLine[]
  moneyIn: DayBookCategoryLine[]
  moneyOut: DayBookCategoryLine[]
  modes: DayBookModeLine[]
  totals: {
    opening: number
    moneyIn: number
    moneyOut: number
    closing: number
    cashOpening: number
    cashClosing: number
    /** Money moved between the shop's own accounts. */
    transfers: number
  }
  entries: MoneyEntry[]
  events: DayBookEvent[]
}

export interface DayBookEvent {
  id: number
  businessDate: string
  action: 'close' | 'reopen'
  userName: string
  note: string
  createdAt: string
}

export interface DayBookHistoryRow {
  date: string
  status: DayBookDayStatus
  moneyIn: number
  moneyOut: number
  cashDifference: number | null
  closedByName: string
  closedAt: string | null
}

export interface DayBookExpenseHeadLine {
  head: string
  amount: number
  count: number
}

export interface DayBookExpenseSummary {
  from: string
  to: string
  total: number
  heads: DayBookExpenseHeadLine[]
}

export interface BankStatementBalance {
  id: number
  accountId: number
  statementDate: string
  balance: number
  note: string
  createdByName: string
  createdAt: string
  /** The book balance at the end of the statement date. */
  bookBalance: number
  /** The book balance counting only entries cleared on or before that date. */
  clearedBalance: number
  /** Statement balance minus the book balance. */
  difference: number
  /** Statement balance minus the cleared balance. */
  clearedDifference: number
}

export interface MoneyAccountLedgerRow extends MoneyEntry {
  balance: number
}

export interface MoneyAccountLedger {
  account: MoneyAccount
  from: string
  to: string
  opening: number
  closing: number
  /** Opening balance plus every cleared entry up to `to`. */
  clearedBalance: number
  unclearedIn: number
  unclearedOut: number
  rows: MoneyAccountLedgerRow[]
  statements: BankStatementBalance[]
}

export interface MoneyAccountBalance extends MoneyAccount {
  balance: number
  clearedBalance: number
  lastStatement: BankStatementBalance | null
}

export interface DayBookSetupState {
  setupDone: boolean
  startDate: string | null
  installedOn: string
  hasClosedDays: boolean
  accounts: MoneyAccount[]
}

/** Payment modes that leave or enter a bank account rather than a cash wallet. */
export function isBankMode(mode: string): boolean {
  return mode === 'upi' || mode === 'card' || mode === 'bank_transfer'
}

/** The account kind a payment mode settles into, or null when either works. */
export function accountKindForMode(mode: string): MoneyAccountKind | null {
  if (mode === 'cash') return 'cash'
  if (isBankMode(mode)) return 'bank'
  return null
}
