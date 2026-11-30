import type Database from 'better-sqlite3'
import { roundMoney } from '@shared/billing/pricing'
import {
  accountKindForMode,
  type MoneyAccountKind,
  type MoneyCategory,
  type MoneyDirection,
} from '@shared/dayBook'
import { HttpError } from '../lib/http'
import { currentActor } from '../lib/requestContext'
import { getShopSetting } from '../lib/settingsStore'

const EPSILON = 0.005
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface MoneyAccountRow {
  id: number
  name: string
  kind: MoneyAccountKind
  bank_name: string
  account_number: string
  ifsc: string
  opening_balance: number
  is_default: number
  is_active: number
  sort_order: number
}

export function displayDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.slice(0, 10))
  if (!match) return iso
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`
}

/** The Daily Ledger start date, or null until an admin sets it up. */
export function dayBookStartDate(db: Database.Database): string | null {
  const value = getShopSetting(db, 'day_book_start_date', '').trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null
}

export function isDayClosed(db: Database.Database, date: string): boolean {
  const row = db
    .prepare(`SELECT status FROM day_book_days WHERE business_date = ?`)
    .get(date) as { status: string } | undefined
  return row?.status === 'closed'
}

/** Throws when money would land on a closed day. */
export function assertDayOpen(db: Database.Database, date: string): void {
  if (isDayClosed(db, date)) {
    throw new HttpError(
      409,
      `The Daily Ledger for ${displayDate(date)} is closed. Ask an admin to reopen that day first.`,
    )
  }
}

/**
 * For entries typed on the Daily Ledger itself: refuses a closed day, and a
 * date before the start, where the entry would sit outside every balance.
 */
export function assertDayWritable(db: Database.Database, date: string): void {
  const start = dayBookStartDate(db)
  if (start && date < start) {
    throw new HttpError(
      409,
      `The Daily Ledger starts on ${displayDate(start)}. Use a date on or after it for money taken or paid now.`,
    )
  }
  assertDayOpen(db, date)
}

export function loadMoneyAccountRow(db: Database.Database, id: number): MoneyAccountRow | undefined {
  return db.prepare(`SELECT * FROM money_accounts WHERE id = ?`).get(id) as
    | MoneyAccountRow
    | undefined
}

function activeAccounts(db: Database.Database, kind: MoneyAccountKind): MoneyAccountRow[] {
  return db
    .prepare(
      `SELECT * FROM money_accounts WHERE is_active = 1 AND kind = ?
       ORDER BY is_default DESC, sort_order, id`,
    )
    .all(kind) as MoneyAccountRow[]
}

function modeLabel(mode: string): string {
  switch (mode) {
    case 'upi':
      return 'UPI'
    case 'card':
      return 'Card'
    case 'bank_transfer':
      return 'Bank transfer'
    case 'cash':
      return 'Cash'
    default:
      return 'This'
  }
}

/**
 * Pick the account a payment settles into. An account the person chose wins,
 * as long as it suits the mode. Without one, the only account of the right
 * kind is used. Before the Daily Ledger is set up an ambiguous payment is simply
 * not posted (returns null); after setup the person must choose.
 */
export function resolveMoneyAccount(
  db: Database.Database,
  mode: string,
  accountId?: number | null,
): MoneyAccountRow | null {
  const kind = accountKindForMode(mode)
  if (accountId != null) {
    const row = loadMoneyAccountRow(db, accountId)
    if (!row || row.is_active !== 1) {
      throw new HttpError(400, 'That money account is not available. Choose another one.')
    }
    if (kind && row.kind !== kind) {
      throw new HttpError(
        400,
        kind === 'cash'
          ? 'Cash must go to a cash wallet, not a bank account'
          : `${modeLabel(mode)} money must go to a bank account, not a cash wallet`,
      )
    }
    return row
  }

  const setupDone = dayBookStartDate(db) !== null
  if (kind === null) {
    if (!setupDone) return null
    throw new HttpError(400, 'Choose the money account for this payment')
  }
  const candidates = activeAccounts(db, kind)
  if (kind === 'cash' && candidates.length > 0) {
    // The default wallet (or the first one) takes cash when none was chosen.
    return candidates[0]
  }
  if (candidates.length === 1) return candidates[0]
  if (!setupDone) return null
  if (candidates.length === 0) {
    throw new HttpError(
      400,
      kind === 'cash'
        ? 'Add a cash wallet in Daily Ledger → Accounts first'
        : `Add a bank account in Daily Ledger → Accounts before taking ${modeLabel(mode)} payments`,
    )
  }
  throw new HttpError(400, `Choose which bank account this ${modeLabel(mode)} payment used`)
}

export interface PostMoneyInput {
  date: string
  mode: string
  accountId?: number | null
  direction: MoneyDirection
  amount: number
  category: MoneyCategory
  sourceType: string
  sourceId?: number | null
  description?: string
  reference?: string
  note?: string
  head?: string
  transferGroup?: string | null
}

function insertEntry(db: Database.Database, account: MoneyAccountRow, input: PostMoneyInput, amount: number): number {
  const actor = currentActor()
  const info = db
    .prepare(
      `INSERT INTO money_entries (
         entry_date, account_id, direction, amount, category, source_type, source_id,
         transfer_group, mode, reference, description, head, note, created_by, created_by_name
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.date,
      account.id,
      input.direction,
      amount,
      input.category,
      input.sourceType,
      input.sourceId ?? null,
      input.transferGroup ?? null,
      input.mode,
      (input.reference ?? '').trim(),
      (input.description ?? '').trim(),
      (input.head ?? '').trim(),
      (input.note ?? '').trim(),
      actor.userId,
      actor.userName,
    )
  return Number(info.lastInsertRowid)
}

/**
 * Write one Daily Ledger posting. Call it inside the same transaction as the money
 * event so the two can never drift. Returns the posting id, or null when there
 * was nothing to post (zero amount, or no account before setup).
 */
export function postMoney(db: Database.Database, input: PostMoneyInput): number | null {
  const amount = roundMoney(input.amount)
  if (amount <= EPSILON) return null
  // Money dated before the book began (an old paper ticket typed in after
  // go-live, its old interest) is recorded on the loan but is not part of
  // the Daily Ledger. Its cash moved before the opening balances were taken.
  const start = dayBookStartDate(db)
  if (start && input.date < start) return null
  const account = resolveMoneyAccount(db, input.mode, input.accountId)
  if (!account) return null
  assertDayOpen(db, input.date)
  return insertEntry(db, account, input, amount)
}

/** Post to an account that is already known (manual entries and transfers). */
export function postToAccount(
  db: Database.Database,
  account: MoneyAccountRow,
  input: PostMoneyInput,
): number | null {
  const amount = roundMoney(input.amount)
  if (amount <= EPSILON) return null
  assertDayWritable(db, input.date)
  return insertEntry(db, account, input, amount)
}

export interface PostingRow {
  id: number
  entry_date: string
  account_id: number
  direction: MoneyDirection
  amount: number
  mode: string
}

export function postingsForSource(
  db: Database.Database,
  sourceType: string,
  sourceId: number,
): PostingRow[] {
  return db
    .prepare(
      `SELECT id, entry_date, account_id, direction, amount, mode FROM money_entries
       WHERE source_type = ? AND source_id = ? ORDER BY id`,
    )
    .all(sourceType, sourceId) as PostingRow[]
}

/** Remove the postings a money event wrote, refusing when any sits on a closed day. */
export function removePostings(db: Database.Database, sourceType: string, sourceId: number): void {
  const rows = postingsForSource(db, sourceType, sourceId)
  for (const row of rows) assertDayOpen(db, row.entry_date)
  db.prepare(`DELETE FROM money_entries WHERE source_type = ? AND source_id = ?`).run(
    sourceType,
    sourceId,
  )
}

/** "ADG0012 · Ravi Kumar" for a pledge, used as a posting description. */
export function pledgeLabel(db: Database.Database, pledgeId: number): string {
  const row = db
    .prepare(
      `SELECT p.receipt_no, COALESCE(c.name, '') AS name
       FROM pledges p LEFT JOIN customers c ON c.id = p.customer_id WHERE p.id = ?`,
    )
    .get(pledgeId) as { receipt_no: string; name: string } | undefined
  if (!row) return ''
  return [row.receipt_no, row.name].filter(Boolean).join(' · ')
}

/** "GS0004 · Lakshmi" for a Gold Savings account. */
export function goldSavingLabel(db: Database.Database, accountId: number): string {
  const row = db
    .prepare(
      `SELECT a.account_no, COALESCE(c.name, '') AS name
       FROM gold_saving_accounts a LEFT JOIN customers c ON c.id = a.customer_id WHERE a.id = ?`,
    )
    .get(accountId) as { account_no: string; name: string } | undefined
  if (!row) return ''
  return [row.account_no, row.name].filter(Boolean).join(' · ')
}
