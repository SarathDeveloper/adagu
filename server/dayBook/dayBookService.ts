import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { roundMoney } from '@shared/billing/pricing'
import {
  DEFAULT_EXPENSE_HEADS,
  MONEY_CATEGORY_LABELS,
  type BankStatementBalance,
  type DayBookAccountLine,
  type DayBookCategoryLine,
  type DayBookDay,
  type DayBookDayStatus,
  type DayBookEvent,
  type DayBookExpenseSummary,
  type DayBookHistoryRow,
  type DayBookModeLine,
  type DayBookSetupState,
  manualKindOf,
  type ManualMoneyKind,
  type MoneyAccount,
  type MoneyAccountBalance,
  type MoneyAccountLedger,
  type MoneyAccountOptions,
  type MoneyCategory,
  type MoneyDirection,
  type MoneyEntry,
} from '@shared/dayBook'
import { localTodayIso } from '@shared/localDate'
import { HttpError } from '../lib/http'
import { currentActor } from '../lib/requestContext'
import { getShopSetting, setShopSetting } from '../lib/settingsStore'
import {
  assertDayOpen,
  assertDayWritable,
  dayBookStartDate,
  displayDate,
  isDayClosed,
  loadMoneyAccountRow,
  postToAccount,
  type MoneyAccountRow,
} from './postings'

const EPSILON = 0.005

/** Display order of categories in the day summary. */
const CATEGORY_ORDER: MoneyCategory[] = [
  'adagu_collection',
  'adagu_auction_sale',
  'gs_collection',
  'due_collection',
  'other_income',
  'owner_in',
  'adagu_loan',
  'adagu_topup',
  'adagu_renewal_loan',
  'adagu_auction_surplus',
  'gs_payout',
  'gs_refund',
  'gs_reversal',
  'expense',
  'owner_out',
  'cash_adjustment',
  'transfer_in',
  'transfer_out',
]

/**
 * Not business money: transfers move it between the shop's own accounts, and a
 * cash short / excess is shown on its own. Both still change account balances.
 */
const NOT_MONEY_FLOW = new Set<MoneyCategory>(['transfer_in', 'transfer_out', 'cash_adjustment'])

// ---------------------------------------------------------------- accounts

export function mapMoneyAccount(row: MoneyAccountRow): MoneyAccount {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    bankName: row.bank_name ?? '',
    accountNumber: row.account_number ?? '',
    ifsc: row.ifsc ?? '',
    openingBalance: roundMoney(row.opening_balance),
    isDefault: row.is_default === 1,
    isActive: row.is_active === 1,
    sortOrder: row.sort_order,
  }
}

export function listMoneyAccounts(db: Database.Database, includeInactive = true): MoneyAccount[] {
  const rows = db
    .prepare(
      `SELECT * FROM money_accounts ${includeInactive ? '' : 'WHERE is_active = 1'}
       ORDER BY kind = 'bank', is_default DESC, sort_order, name COLLATE NOCASE`,
    )
    .all() as MoneyAccountRow[]
  return rows.map(mapMoneyAccount)
}

export function moneyAccountOptions(db: Database.Database): MoneyAccountOptions {
  return {
    setupDone: dayBookStartDate(db) !== null,
    accounts: listMoneyAccounts(db, false).map((account) => ({
      id: account.id,
      name: account.name,
      kind: account.kind,
      isDefault: account.isDefault,
    })),
  }
}

function requireAccount(db: Database.Database, id: number): MoneyAccountRow {
  const row = loadMoneyAccountRow(db, id)
  if (!row) throw new HttpError(404, 'Money account not found')
  return row
}

function assertUniqueName(db: Database.Database, name: string, exceptId?: number): void {
  const clash = db
    .prepare(`SELECT id FROM money_accounts WHERE name = ? COLLATE NOCASE AND id != ?`)
    .get(name.trim(), exceptId ?? 0)
  if (clash) throw new HttpError(400, `An account named "${name.trim()}" already exists`)
}

export interface MoneyAccountInput {
  name: string
  kind: 'cash' | 'bank'
  bankName?: string
  accountNumber?: string
  ifsc?: string
  openingBalance?: number
  isActive?: boolean
  sortOrder?: number
}

export function createMoneyAccount(db: Database.Database, input: MoneyAccountInput): MoneyAccount {
  assertUniqueName(db, input.name)
  const hasDefault = db
    .prepare(`SELECT 1 FROM money_accounts WHERE kind = 'cash' AND is_default = 1 AND is_active = 1`)
    .get()
  const info = db
    .prepare(
      `INSERT INTO money_accounts (
         name, kind, bank_name, account_number, ifsc, opening_balance, is_default, is_active, sort_order
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.name.trim(),
      input.kind,
      input.kind === 'bank' ? (input.bankName ?? '').trim() : '',
      input.kind === 'bank' ? (input.accountNumber ?? '').trim() : '',
      input.kind === 'bank' ? (input.ifsc ?? '').trim().toUpperCase() : '',
      roundMoney(input.openingBalance ?? 0),
      input.kind === 'cash' && !hasDefault ? 1 : 0,
      input.isActive === false ? 0 : 1,
      input.sortOrder ?? 0,
    )
  return mapMoneyAccount(requireAccount(db, Number(info.lastInsertRowid)))
}

export interface MoneyAccountUpdate {
  name?: string
  bankName?: string
  accountNumber?: string
  ifsc?: string
  openingBalance?: number
  isActive?: boolean
  isDefault?: boolean
  sortOrder?: number
}

export function updateMoneyAccount(
  db: Database.Database,
  id: number,
  input: MoneyAccountUpdate,
): MoneyAccount {
  const row = requireAccount(db, id)
  if (input.name !== undefined) assertUniqueName(db, input.name, id)

  if (input.isActive === false && row.is_default === 1) {
    throw new HttpError(400, 'Make another cash wallet the default before turning this one off')
  }
  if (input.isDefault === true) {
    if (row.kind !== 'cash') throw new HttpError(400, 'Only a cash wallet can be the default')
    if (input.isActive === false || row.is_active !== 1) {
      throw new HttpError(400, 'An inactive wallet cannot be the default')
    }
  }
  if (
    input.openingBalance !== undefined &&
    roundMoney(input.openingBalance) !== roundMoney(row.opening_balance) &&
    hasClosedDays(db)
  ) {
    // Every closed day's counted cash rests on the opening balance.
    throw new HttpError(
      400,
      'Opening balances are fixed once a day has been closed. Record an adjustment entry instead.',
    )
  }

  db.prepare(
    `UPDATE money_accounts SET
       name = ?, bank_name = ?, account_number = ?, ifsc = ?, opening_balance = ?,
       is_active = ?, sort_order = ?, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(
    (input.name ?? row.name).trim(),
    row.kind === 'bank' ? (input.bankName ?? row.bank_name).trim() : '',
    row.kind === 'bank' ? (input.accountNumber ?? row.account_number).trim() : '',
    row.kind === 'bank' ? (input.ifsc ?? row.ifsc).trim().toUpperCase() : '',
    roundMoney(input.openingBalance ?? row.opening_balance),
    input.isActive === undefined ? row.is_active : input.isActive ? 1 : 0,
    input.sortOrder ?? row.sort_order,
    id,
  )
  if (input.isDefault === true) {
    db.prepare(`UPDATE money_accounts SET is_default = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE kind = 'cash'`).run(id)
  }
  return mapMoneyAccount(requireAccount(db, id))
}

/** Delete an unused account. One with postings can only be turned off. */
export function deleteMoneyAccount(db: Database.Database, id: number): void {
  const row = requireAccount(db, id)
  if (row.is_default === 1) {
    throw new HttpError(400, 'The default cash wallet cannot be deleted')
  }
  const used = db
    .prepare(
      `SELECT 1 FROM money_entries WHERE account_id = ?
       UNION ALL SELECT 1 FROM day_book_counts WHERE account_id = ? LIMIT 1`,
    )
    .get(id, id)
  if (used) {
    throw new HttpError(400, 'This account has entries. Turn it off instead of deleting it.')
  }
  db.prepare(`DELETE FROM money_accounts WHERE id = ?`).run(id)
}

// ---------------------------------------------------------------- setup

export function hasClosedDays(db: Database.Database): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM day_book_days WHERE status = 'closed' LIMIT 1`).get())
}

function installedOn(db: Database.Database): string {
  const value = getShopSetting(db, 'day_book_installed_on', '').trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : localTodayIso()
}

export function dayBookSetupState(db: Database.Database): DayBookSetupState {
  const startDate = dayBookStartDate(db)
  return {
    setupDone: startDate !== null,
    startDate,
    installedOn: installedOn(db),
    hasClosedDays: hasClosedDays(db),
    accounts: listMoneyAccounts(db),
  }
}

export function setupDayBook(
  db: Database.Database,
  input: { startDate: string; openingBalances: { accountId: number; openingBalance: number }[] },
): DayBookSetupState {
  const current = dayBookStartDate(db)
  if (hasClosedDays(db) && current !== input.startDate) {
    throw new HttpError(400, 'The start date is fixed once a day has been closed')
  }
  const since = installedOn(db)
  if (input.startDate < since) {
    // Nothing was posted before this update was installed.
    throw new HttpError(
      400,
      `The Daily Ledger can start on ${displayDate(since)} at the earliest, when it was installed`,
    )
  }
  if (input.startDate > localTodayIso()) {
    throw new HttpError(400, 'The start date cannot be in the future')
  }
  for (const line of input.openingBalances) {
    updateMoneyAccount(db, line.accountId, { openingBalance: line.openingBalance })
  }
  setShopSetting(db, 'day_book_start_date', input.startDate)
  return dayBookSetupState(db)
}

function requireSetup(db: Database.Database): string {
  const start = dayBookStartDate(db)
  if (!start) throw new HttpError(409, 'Set up the Daily Ledger first')
  return start
}

// ---------------------------------------------------------------- entries

interface MoneyEntryRow {
  id: number
  entry_date: string
  account_id: number
  account_name: string
  account_kind: 'cash' | 'bank'
  direction: MoneyDirection
  amount: number
  category: MoneyCategory
  source_type: string
  source_id: number | null
  transfer_group: string | null
  mode: string
  reference: string
  description: string
  head: string
  note: string
  cleared_date: string | null
  created_by_name: string
  created_at: string
  edited_by_name: string
  edited_at: string | null
}

const ENTRY_SELECT = `
  SELECT e.*, a.name AS account_name, a.kind AS account_kind
  FROM money_entries e JOIN money_accounts a ON a.id = e.account_id`

function mapEntry(row: MoneyEntryRow, closed: boolean): MoneyEntry {
  return {
    id: row.id,
    entryDate: row.entry_date,
    accountId: row.account_id,
    accountName: row.account_name,
    accountKind: row.account_kind,
    direction: row.direction,
    amount: roundMoney(row.amount),
    category: row.category,
    sourceType: row.source_type,
    sourceId: row.source_id,
    transferGroup: row.transfer_group,
    mode: row.mode,
    reference: row.reference ?? '',
    description: row.description ?? '',
    head: row.head ?? '',
    note: row.note ?? '',
    clearedDate: row.cleared_date,
    createdByName: row.created_by_name ?? '',
    createdAt: row.created_at,
    editedByName: row.edited_by_name ?? '',
    editedAt: row.edited_at ?? null,
    deletable: row.source_type === 'manual' && !closed,
  }
}

function closedDates(db: Database.Database, dates: string[]): Set<string> {
  if (dates.length === 0) return new Set()
  const unique = [...new Set(dates)]
  const rows = db
    .prepare(
      `SELECT business_date FROM day_book_days
       WHERE status = 'closed' AND business_date IN (${unique.map(() => '?').join(',')})`,
    )
    .all(...unique) as { business_date: string }[]
  return new Set(rows.map((row) => row.business_date))
}

function mapEntries(db: Database.Database, rows: MoneyEntryRow[]): MoneyEntry[] {
  const closed = closedDates(
    db,
    rows.map((row) => row.entry_date),
  )
  return rows.map((row) => mapEntry(row, closed.has(row.entry_date)))
}

export interface ManualEntryInput {
  entryDate: string
  kind: ManualMoneyKind
  accountId: number
  toAccountId?: number
  amount: number
  head?: string
  reference?: string
  note?: string
}

const MANUAL_CATEGORY: Record<Exclude<ManualMoneyKind, 'transfer'>, { category: MoneyCategory; direction: MoneyDirection }> = {
  expense: { category: 'expense', direction: 'out' },
  other_income: { category: 'other_income', direction: 'in' },
  owner_in: { category: 'owner_in', direction: 'in' },
  owner_out: { category: 'owner_out', direction: 'out' },
}

function activeAccount(db: Database.Database, id: number): MoneyAccountRow {
  const row = loadMoneyAccountRow(db, id)
  if (!row || row.is_active !== 1) {
    throw new HttpError(400, 'That money account is not available. Choose another one.')
  }
  return row
}

/**
 * How money moves in or out of an account typed into the Daily Ledger by hand.
 * Each side of a transfer takes its own account's mode, so a cash deposit
 * leaves the drawer as cash and lands in the bank as a bank entry.
 */
function accountMode(account: { kind: string }): 'cash' | 'bank_transfer' {
  return account.kind === 'cash' ? 'cash' : 'bank_transfer'
}

export function addManualEntry(db: Database.Database, input: ManualEntryInput): MoneyEntry[] {
  const start = requireSetup(db)
  if (input.entryDate < start) {
    throw new HttpError(400, `The Daily Ledger starts on ${displayDate(start)}`)
  }
  if (input.entryDate > localTodayIso()) {
    throw new HttpError(400, 'An entry cannot be dated in the future')
  }
  const from = activeAccount(db, input.accountId)
  const ids: number[] = []

  if (input.kind === 'transfer') {
    const to = activeAccount(db, input.toAccountId ?? 0)
    const group = randomUUID()
    const description = `${from.name} → ${to.name}`
    const outId = postToAccount(db, from, {
      date: input.entryDate,
      mode: accountMode(from),
      direction: 'out',
      amount: input.amount,
      category: 'transfer_out',
      sourceType: 'manual',
      transferGroup: group,
      description,
      reference: input.reference,
      note: input.note,
    })
    const inId = postToAccount(db, to, {
      date: input.entryDate,
      mode: accountMode(to),
      direction: 'in',
      amount: input.amount,
      category: 'transfer_in',
      sourceType: 'manual',
      transferGroup: group,
      description,
      reference: input.reference,
      note: input.note,
    })
    for (const id of [outId, inId]) if (id) ids.push(id)
  } else {
    const spec = MANUAL_CATEGORY[input.kind]
    const head = (input.head ?? '').trim()
    const id = postToAccount(db, from, {
      date: input.entryDate,
      mode: accountMode(from),
      direction: spec.direction,
      amount: input.amount,
      category: spec.category,
      sourceType: 'manual',
      head,
      description: head || MONEY_CATEGORY_LABELS[spec.category],
      reference: input.reference,
      note: input.note,
    })
    if (id) ids.push(id)
  }
  if (ids.length === 0) throw new HttpError(400, 'Enter an amount')
  const rows = db
    .prepare(`${ENTRY_SELECT} WHERE e.id IN (${ids.map(() => '?').join(',')}) ORDER BY e.id`)
    .all(...ids) as MoneyEntryRow[]
  return mapEntries(db, rows)
}

export interface ManualEntryUpdate {
  entryDate: string
  accountId: number
  toAccountId?: number
  amount: number
  head?: string
  reference?: string
  note?: string
}

/**
 * Correct a typed entry in place. Its type stays; the old and the new date
 * must both be open, and the change is stamped with who made it. A bank tick
 * is cleared when the account or amount changes, since it no longer matches.
 */
export function updateManualEntry(db: Database.Database, id: number, input: ManualEntryUpdate): MoneyEntry[] {
  const row = db.prepare(`SELECT * FROM money_entries WHERE id = ?`).get(id) as
    | {
        id: number
        source_type: string
        category: MoneyCategory
        transfer_group: string | null
        entry_date: string
        account_id: number
        amount: number
        direction: MoneyDirection
      }
    | undefined
  if (!row) throw new HttpError(404, 'Entry not found')
  const kind = row.source_type === 'manual' ? manualKindOf(row.category) : null
  if (!kind) {
    throw new HttpError(
      400,
      'This entry came from a counter payment. Undo or reverse the payment where it was taken.',
    )
  }
  if (input.entryDate > localTodayIso()) {
    throw new HttpError(400, 'An entry cannot be dated in the future')
  }
  if (kind === 'expense' && !(input.head ?? '').trim()) {
    throw new HttpError(400, 'Choose an expense head')
  }

  const sides = row.transfer_group
    ? (db
        .prepare(`SELECT * FROM money_entries WHERE transfer_group = ? ORDER BY id`)
        .all(row.transfer_group) as (typeof row)[])
    : [row]
  for (const side of sides) assertDayOpen(db, side.entry_date)
  assertDayWritable(db, input.entryDate)

  const amount = roundMoney(input.amount)
  const actor = currentActor()
  const update = db.prepare(
    `UPDATE money_entries SET
       entry_date = ?, account_id = ?, amount = ?, mode = ?, description = ?, head = ?,
       reference = ?, note = ?,
       cleared_date = CASE WHEN account_id = ? AND amount = ? THEN cleared_date ELSE NULL END,
       edited_by_name = ?, edited_at = datetime('now')
     WHERE id = ?`,
  )

  if (kind === 'transfer') {
    const out = sides.find((side) => side.direction === 'out')
    const into = sides.find((side) => side.direction === 'in')
    if (!out || !into) throw new HttpError(400, 'This transfer is incomplete')
    const from = activeOrSameAccount(db, input.accountId, out.account_id)
    const to = activeOrSameAccount(db, input.toAccountId ?? into.account_id, into.account_id)
    if (from.id === to.id) throw new HttpError(400, 'A transfer needs two different accounts')
    const description = `${from.name} → ${to.name}`
    for (const [side, account] of [
      [out, from],
      [into, to],
    ] as const) {
      update.run(
        input.entryDate,
        account.id,
        amount,
        accountMode(account),
        description,
        '',
        (input.reference ?? '').trim(),
        (input.note ?? '').trim(),
        account.id,
        amount,
        actor.userName,
        side.id,
      )
    }
  } else {
    const account = activeOrSameAccount(db, input.accountId, row.account_id)
    const head = (input.head ?? '').trim()
    update.run(
      input.entryDate,
      account.id,
      amount,
      accountMode(account),
      head || MONEY_CATEGORY_LABELS[row.category],
      head,
      (input.reference ?? '').trim(),
      (input.note ?? '').trim(),
      account.id,
      amount,
      actor.userName,
      row.id,
    )
  }

  const ids = sides.map((side) => side.id)
  const rows = db
    .prepare(`${ENTRY_SELECT} WHERE e.id IN (${ids.map(() => '?').join(',')}) ORDER BY e.id`)
    .all(...ids) as MoneyEntryRow[]
  return mapEntries(db, rows)
}

/** An entry may keep an account that has since been turned off; a new choice must be active. */
function activeOrSameAccount(db: Database.Database, id: number, currentId: number): MoneyAccountRow {
  if (id === currentId) return requireAccount(db, id)
  return activeAccount(db, id)
}

/** Delete a manual entry (both sides of a transfer). Counter postings cannot be deleted here. */
export function deleteManualEntry(db: Database.Database, id: number): void {
  const row = db.prepare(`SELECT * FROM money_entries WHERE id = ?`).get(id) as
    | { id: number; source_type: string; transfer_group: string | null; entry_date: string }
    | undefined
  if (!row) throw new HttpError(404, 'Entry not found')
  if (row.source_type !== 'manual') {
    throw new HttpError(
      400,
      'This entry came from a counter payment. Undo or reverse the payment where it was taken.',
    )
  }
  assertDayOpen(db, row.entry_date)
  if (row.transfer_group) {
    const sides = db
      .prepare(`SELECT entry_date FROM money_entries WHERE transfer_group = ?`)
      .all(row.transfer_group) as { entry_date: string }[]
    for (const side of sides) assertDayOpen(db, side.entry_date)
    db.prepare(`DELETE FROM money_entries WHERE transfer_group = ?`).run(row.transfer_group)
    return
  }
  db.prepare(`DELETE FROM money_entries WHERE id = ?`).run(id)
}

/** Tick (or untick) a bank entry as seen on the bank statement. */
export function setEntryCleared(db: Database.Database, id: number, clearedDate: string | null): MoneyEntry {
  const row = db.prepare(`${ENTRY_SELECT} WHERE e.id = ?`).get(id) as MoneyEntryRow | undefined
  if (!row) throw new HttpError(404, 'Entry not found')
  if (row.account_kind !== 'bank') {
    throw new HttpError(400, 'Only bank entries are matched against a statement')
  }
  if (clearedDate && clearedDate < row.entry_date) {
    throw new HttpError(400, 'The cleared date cannot be before the entry date')
  }
  db.prepare(`UPDATE money_entries SET cleared_date = ? WHERE id = ?`).run(clearedDate, id)
  return mapEntries(db, [db.prepare(`${ENTRY_SELECT} WHERE e.id = ?`).get(id) as MoneyEntryRow])[0]
}

export function expenseHeads(db: Database.Database): string[] {
  const used = db
    .prepare(
      `SELECT head FROM money_entries WHERE category = 'expense' AND head != ''
       GROUP BY head COLLATE NOCASE ORDER BY COUNT(*) DESC, head LIMIT 50`,
    )
    .all() as { head: string }[]
  const heads = used.map((row) => row.head)
  for (const head of DEFAULT_EXPENSE_HEADS) {
    if (!heads.some((existing) => existing.toLowerCase() === head.toLowerCase())) heads.push(head)
  }
  return heads
}

// ---------------------------------------------------------------- balances

/** Opening balance plus every posting from the start date up to (not including) `date`. */
function balancesBefore(db: Database.Database, start: string, date: string): Map<number, number> {
  const rows = db
    .prepare(
      `SELECT a.id,
              a.opening_balance + COALESCE((
                SELECT ROUND(SUM(CASE WHEN e.direction = 'in' THEN e.amount ELSE -e.amount END), 2)
                FROM money_entries e
                WHERE e.account_id = a.id AND e.entry_date >= ? AND e.entry_date < ?
              ), 0) AS balance
       FROM money_accounts a`,
    )
    .all(start, date) as { id: number; balance: number }[]
  return new Map(rows.map((row) => [row.id, roundMoney(row.balance)]))
}

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

export function accountBalances(db: Database.Database, asOf = localTodayIso()): MoneyAccountBalance[] {
  const start = dayBookStartDate(db) ?? installedOn(db)
  const balances = balancesBefore(db, start, nextDay(asOf))
  const cleared = db
    .prepare(
      `SELECT a.id,
              a.opening_balance + COALESCE((
                SELECT ROUND(SUM(CASE WHEN e.direction = 'in' THEN e.amount ELSE -e.amount END), 2)
                FROM money_entries e
                WHERE e.account_id = a.id AND e.entry_date >= ? AND e.cleared_date IS NOT NULL
                  AND e.cleared_date <= ?
              ), 0) AS balance
       FROM money_accounts a`,
    )
    .all(start, asOf) as { id: number; balance: number }[]
  const clearedById = new Map(cleared.map((row) => [row.id, roundMoney(row.balance)]))
  return listMoneyAccounts(db).map((account) => {
    const statements = statementsFor(db, account.id, start)
    return {
      ...account,
      balance: balances.get(account.id) ?? 0,
      clearedBalance: clearedById.get(account.id) ?? account.openingBalance,
      lastStatement: statements[statements.length - 1] ?? null,
    }
  })
}

// ---------------------------------------------------------------- the day

interface DayRow {
  business_date: string
  status: 'closed' | 'reopened'
  note: string
  closed_by_name: string
  closed_at: string | null
  reopened_by_name: string
  reopened_at: string | null
  reopen_reason: string
}

function loadDayRow(db: Database.Database, date: string): DayRow | undefined {
  return db.prepare(`SELECT * FROM day_book_days WHERE business_date = ?`).get(date) as
    | DayRow
    | undefined
}

function loadEvents(db: Database.Database, date: string): DayBookEvent[] {
  const rows = db
    .prepare(`SELECT * FROM day_book_events WHERE business_date = ? ORDER BY id`)
    .all(date) as {
    id: number
    business_date: string
    action: 'close' | 'reopen'
    user_name: string
    note: string
    created_at: string
  }[]
  return rows.map((row) => ({
    id: row.id,
    businessDate: row.business_date,
    action: row.action,
    userName: row.user_name,
    note: row.note,
    createdAt: row.created_at,
  }))
}

function categoryLines(entries: MoneyEntry[], direction: MoneyDirection): DayBookCategoryLine[] {
  const totals = new Map<MoneyCategory, { amount: number; count: number }>()
  for (const entry of entries) {
    if (entry.direction !== direction || NOT_MONEY_FLOW.has(entry.category)) continue
    const current = totals.get(entry.category) ?? { amount: 0, count: 0 }
    current.amount += entry.amount
    current.count += 1
    totals.set(entry.category, current)
  }
  return CATEGORY_ORDER.filter((category) => totals.has(category)).map((category) => ({
    category,
    label: MONEY_CATEGORY_LABELS[category],
    amount: roundMoney(totals.get(category)!.amount),
    count: totals.get(category)!.count,
  }))
}

function modeLines(entries: MoneyEntry[]): DayBookModeLine[] {
  const totals = new Map<string, DayBookModeLine>()
  for (const entry of entries) {
    if (NOT_MONEY_FLOW.has(entry.category)) continue
    const mode = entry.mode || 'other'
    const line = totals.get(mode) ?? { mode, moneyIn: 0, moneyOut: 0 }
    if (entry.direction === 'in') line.moneyIn += entry.amount
    else line.moneyOut += entry.amount
    totals.set(mode, line)
  }
  const order = ['cash', 'upi', 'card', 'bank_transfer', 'other']
  const rank = (mode: string) => {
    const index = order.indexOf(mode)
    return index === -1 ? order.length : index
  }
  return [...totals.values()]
    .map((line) => ({ ...line, moneyIn: roundMoney(line.moneyIn), moneyOut: roundMoney(line.moneyOut) }))
    .sort((a, b) => rank(a.mode) - rank(b.mode))
}

function sumDirection(entries: MoneyEntry[], direction: MoneyDirection): number {
  return roundMoney(
    entries
      .filter((entry) => entry.direction === direction && !NOT_MONEY_FLOW.has(entry.category))
      .reduce((sum, entry) => sum + entry.amount, 0),
  )
}

export function dayBookDay(db: Database.Database, date: string): DayBookDay {
  const startDate = dayBookStartDate(db)
  const effectiveStart = startDate ?? installedOn(db)
  const beforeStart = date < effectiveStart
  const dayRow = loadDayRow(db, date)
  const status: DayBookDayStatus = dayRow?.status ?? 'open'
  const closed = status === 'closed'

  const rows = db
    .prepare(`${ENTRY_SELECT} WHERE e.entry_date = ? ORDER BY e.id`)
    .all(date) as MoneyEntryRow[]
  const entries = rows.map((row) => mapEntry(row, closed))

  const accounts = listMoneyAccounts(db)
  const opening = beforeStart ? new Map<number, number>() : balancesBefore(db, effectiveStart, date)
  const counts = new Map(
    (
      db.prepare(`SELECT * FROM day_book_counts WHERE business_date = ?`).all(date) as {
        account_id: number
        counted: number
        difference: number
      }[]
    ).map((row) => [row.account_id, row]),
  )

  const lines: DayBookAccountLine[] = accounts
    .map((account) => {
      const own = entries.filter((entry) => entry.accountId === account.id)
      const moneyIn = roundMoney(own.filter((e) => e.direction === 'in').reduce((s, e) => s + e.amount, 0))
      const moneyOut = roundMoney(own.filter((e) => e.direction === 'out').reduce((s, e) => s + e.amount, 0))
      const open = beforeStart ? 0 : (opening.get(account.id) ?? 0)
      const count = closed ? counts.get(account.id) : undefined
      return {
        accountId: account.id,
        name: account.name,
        kind: account.kind,
        opening: open,
        moneyIn,
        moneyOut,
        closing: roundMoney(open + moneyIn - moneyOut),
        counted: count ? roundMoney(count.counted) : null,
        difference: count ? roundMoney(count.difference) : null,
        active: account.isActive,
      }
    })
    // An inactive account only shows while it still holds money or moved money today.
    .filter((line) => line.active || Math.abs(line.opening) > EPSILON || line.moneyIn > 0 || line.moneyOut > 0)
    .map(({ active: _active, ...line }) => line)

  const sum = (pick: (line: DayBookAccountLine) => number, kind?: 'cash') =>
    roundMoney(
      lines.filter((line) => !kind || line.kind === kind).reduce((total, line) => total + pick(line), 0),
    )

  return {
    date,
    startDate,
    setupDone: startDate !== null,
    beforeStart,
    status,
    note: dayRow?.note ?? '',
    closedByName: dayRow?.closed_by_name ?? '',
    closedAt: dayRow?.closed_at ?? null,
    reopenedByName: dayRow?.reopened_by_name ?? '',
    reopenedAt: dayRow?.reopened_at ?? null,
    reopenReason: dayRow?.reopen_reason ?? '',
    accounts: lines,
    moneyIn: categoryLines(entries, 'in'),
    moneyOut: categoryLines(entries, 'out'),
    modes: modeLines(entries),
    totals: {
      opening: sum((line) => line.opening),
      moneyIn: sumDirection(entries, 'in'),
      moneyOut: sumDirection(entries, 'out'),
      closing: sum((line) => line.closing),
      cashOpening: sum((line) => line.opening, 'cash'),
      cashClosing: sum((line) => line.closing, 'cash'),
      transfers: roundMoney(
        entries
          .filter((entry) => entry.category === 'transfer_out')
          .reduce((total, entry) => total + entry.amount, 0),
      ),
    },
    entries,
    events: loadEvents(db, date),
  }
}

export interface CloseDayInput {
  date: string
  counts: { accountId: number; counted: number }[]
  note?: string
}

export function closeDay(db: Database.Database, input: CloseDayInput): DayBookDay {
  const start = requireSetup(db)
  if (input.date < start) {
    throw new HttpError(400, `The Daily Ledger starts on ${displayDate(start)}`)
  }
  if (input.date > localTodayIso()) {
    throw new HttpError(400, 'A future day cannot be closed')
  }
  if (isDayClosed(db, input.date)) {
    throw new HttpError(400, `${displayDate(input.date)} is already closed`)
  }

  const day = dayBookDay(db, input.date)
  const wallets = day.accounts.filter((line) => line.kind === 'cash')
  const counted = new Map(input.counts.map((line) => [line.accountId, roundMoney(line.counted)]))
  for (const wallet of wallets) {
    if (!counted.has(wallet.accountId)) {
      throw new HttpError(400, `Enter the counted cash for ${wallet.name}`)
    }
  }

  const actor = currentActor()
  db.prepare(`DELETE FROM day_book_counts WHERE business_date = ?`).run(input.date)
  for (const wallet of wallets) {
    const count = counted.get(wallet.accountId) ?? 0
    const difference = roundMoney(count - wallet.closing)
    db.prepare(
      `INSERT INTO day_book_counts (business_date, account_id, expected, counted, difference)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(input.date, wallet.accountId, wallet.closing, count, difference)
    if (Math.abs(difference) > EPSILON) {
      // The next day opens with what was actually in the drawer.
      postToAccount(db, requireAccount(db, wallet.accountId), {
        date: input.date,
        mode: 'cash',
        direction: difference > 0 ? 'in' : 'out',
        amount: Math.abs(difference),
        category: 'cash_adjustment',
        sourceType: 'day_close',
        description: difference > 0 ? 'Cash excess at day close' : 'Cash short at day close',
        note: input.note,
      })
    }
  }

  db.prepare(
    `INSERT INTO day_book_days (business_date, status, note, closed_by_name, closed_at)
     VALUES (?, 'closed', ?, ?, datetime('now'))
     ON CONFLICT(business_date) DO UPDATE SET
       status = 'closed', note = excluded.note, closed_by_name = excluded.closed_by_name,
       closed_at = excluded.closed_at`,
  ).run(input.date, input.note ?? '', actor.userName)
  db.prepare(
    `INSERT INTO day_book_events (business_date, action, user_name, note) VALUES (?, 'close', ?, ?)`,
  ).run(input.date, actor.userName, input.note ?? '')
  return dayBookDay(db, input.date)
}

export function reopenDay(db: Database.Database, input: { date: string; reason: string }): DayBookDay {
  if (!isDayClosed(db, input.date)) {
    throw new HttpError(400, `${displayDate(input.date)} is not closed`)
  }
  const actor = currentActor()
  db.prepare(
    `UPDATE day_book_days SET status = 'reopened', reopened_by_name = ?, reopened_at = datetime('now'),
       reopen_reason = ? WHERE business_date = ?`,
  ).run(actor.userName, input.reason, input.date)
  // The short/excess is worked out again when the day is closed next time.
  db.prepare(`DELETE FROM money_entries WHERE source_type = 'day_close' AND entry_date = ?`).run(input.date)
  db.prepare(`DELETE FROM day_book_counts WHERE business_date = ?`).run(input.date)
  db.prepare(
    `INSERT INTO day_book_events (business_date, action, user_name, note) VALUES (?, 'reopen', ?, ?)`,
  ).run(input.date, actor.userName, input.reason)
  return dayBookDay(db, input.date)
}

// ---------------------------------------------------------------- history

export function dayBookHistory(db: Database.Database, from: string, to: string): DayBookHistoryRow[] {
  const moneyRows = db
    .prepare(
      `SELECT entry_date AS date,
              ROUND(SUM(CASE WHEN direction = 'in' THEN amount ELSE 0 END), 2) AS money_in,
              ROUND(SUM(CASE WHEN direction = 'out' THEN amount ELSE 0 END), 2) AS money_out
       FROM money_entries
       WHERE entry_date BETWEEN ? AND ?
         AND category NOT IN ('transfer_in', 'transfer_out', 'cash_adjustment')
       GROUP BY entry_date`,
    )
    .all(from, to) as { date: string; money_in: number; money_out: number }[]
  const dayRows = db
    .prepare(`SELECT * FROM day_book_days WHERE business_date BETWEEN ? AND ?`)
    .all(from, to) as DayRow[]
  const diffRows = db
    .prepare(
      `SELECT business_date, ROUND(SUM(difference), 2) AS diff FROM day_book_counts
       WHERE business_date BETWEEN ? AND ? GROUP BY business_date`,
    )
    .all(from, to) as { business_date: string; diff: number }[]

  const byDate = new Map<string, DayBookHistoryRow>()
  const ensure = (date: string): DayBookHistoryRow => {
    let row = byDate.get(date)
    if (!row) {
      row = {
        date,
        status: 'open',
        moneyIn: 0,
        moneyOut: 0,
        cashDifference: null,
        closedByName: '',
        closedAt: null,
      }
      byDate.set(date, row)
    }
    return row
  }
  for (const row of moneyRows) {
    const line = ensure(row.date)
    line.moneyIn = roundMoney(row.money_in)
    line.moneyOut = roundMoney(row.money_out)
  }
  for (const row of dayRows) {
    const line = ensure(row.business_date)
    line.status = row.status
    line.closedByName = row.closed_by_name
    line.closedAt = row.closed_at
  }
  for (const row of diffRows) ensure(row.business_date).cashDifference = roundMoney(row.diff)
  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date))
}

export function expenseSummary(db: Database.Database, from: string, to: string): DayBookExpenseSummary {
  const rows = db
    .prepare(
      `SELECT CASE WHEN head = '' THEN 'Other' ELSE head END AS head,
              ROUND(SUM(amount), 2) AS amount, COUNT(*) AS count
       FROM money_entries
       WHERE category = 'expense' AND entry_date BETWEEN ? AND ?
       GROUP BY head COLLATE NOCASE ORDER BY amount DESC`,
    )
    .all(from, to) as { head: string; amount: number; count: number }[]
  const heads = rows.map((row) => ({ head: row.head, amount: roundMoney(row.amount), count: row.count }))
  return {
    from,
    to,
    total: roundMoney(heads.reduce((sum, row) => sum + row.amount, 0)),
    heads,
  }
}

// ---------------------------------------------------------------- account ledger and statements

interface StatementRow {
  id: number
  account_id: number
  statement_date: string
  balance: number
  note: string
  created_by_name: string
  created_at: string
}

function statementsFor(db: Database.Database, accountId: number, start: string): BankStatementBalance[] {
  const rows = db
    .prepare(
      `SELECT * FROM bank_statement_balances WHERE account_id = ? ORDER BY statement_date, id`,
    )
    .all(accountId) as StatementRow[]
  if (rows.length === 0) return []
  const account = requireAccount(db, accountId)
  const bookStmt = db.prepare(
    `SELECT COALESCE(ROUND(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 2), 0) AS n
     FROM money_entries WHERE account_id = ? AND entry_date >= ? AND entry_date <= ?`,
  )
  const clearedStmt = db.prepare(
    `SELECT COALESCE(ROUND(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 2), 0) AS n
     FROM money_entries WHERE account_id = ? AND entry_date >= ?
       AND cleared_date IS NOT NULL AND cleared_date <= ?`,
  )
  return rows.map((row) => {
    const book = roundMoney(
      account.opening_balance + (bookStmt.get(accountId, start, row.statement_date) as { n: number }).n,
    )
    const cleared = roundMoney(
      account.opening_balance + (clearedStmt.get(accountId, start, row.statement_date) as { n: number }).n,
    )
    return {
      id: row.id,
      accountId: row.account_id,
      statementDate: row.statement_date,
      balance: roundMoney(row.balance),
      note: row.note,
      createdByName: row.created_by_name,
      createdAt: row.created_at,
      bookBalance: book,
      clearedBalance: cleared,
      difference: roundMoney(row.balance - book),
      clearedDifference: roundMoney(row.balance - cleared),
    }
  })
}

export function addStatementBalance(
  db: Database.Database,
  accountId: number,
  input: { statementDate: string; balance: number; note?: string },
): BankStatementBalance {
  const account = requireAccount(db, accountId)
  if (account.kind !== 'bank') throw new HttpError(400, 'Statement balances are for bank accounts')
  const start = requireSetup(db)
  if (input.statementDate < start) {
    throw new HttpError(400, `The Daily Ledger starts on ${displayDate(start)}`)
  }
  const info = db
    .prepare(
      `INSERT INTO bank_statement_balances (account_id, statement_date, balance, note, created_by_name)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(accountId, input.statementDate, roundMoney(input.balance), input.note ?? '', currentActor().userName)
  const id = Number(info.lastInsertRowid)
  return statementsFor(db, accountId, start).find((row) => row.id === id)!
}

export function deleteStatementBalance(db: Database.Database, id: number): void {
  const result = db.prepare(`DELETE FROM bank_statement_balances WHERE id = ?`).run(id)
  if (result.changes === 0) throw new HttpError(404, 'Statement balance not found')
}

export function accountLedger(
  db: Database.Database,
  accountId: number,
  from: string,
  to: string,
): MoneyAccountLedger {
  const account = requireAccount(db, accountId)
  const start = dayBookStartDate(db) ?? installedOn(db)
  const effectiveFrom = from < start ? start : from
  const opening = balancesBefore(db, start, effectiveFrom).get(accountId) ?? 0
  const rows = db
    .prepare(
      `${ENTRY_SELECT} WHERE e.account_id = ? AND e.entry_date >= ? AND e.entry_date <= ?
       ORDER BY e.entry_date, e.id`,
    )
    .all(accountId, effectiveFrom, to) as MoneyEntryRow[]
  let running = opening
  const ledgerRows = mapEntries(db, rows).map((entry) => {
    running = roundMoney(running + (entry.direction === 'in' ? entry.amount : -entry.amount))
    return { ...entry, balance: running }
  })
  const uncleared = db
    .prepare(
      `SELECT
         COALESCE(ROUND(SUM(CASE WHEN direction = 'in' THEN amount ELSE 0 END), 2), 0) AS money_in,
         COALESCE(ROUND(SUM(CASE WHEN direction = 'out' THEN amount ELSE 0 END), 2), 0) AS money_out
       FROM money_entries
       WHERE account_id = ? AND entry_date >= ? AND entry_date <= ?
         AND (cleared_date IS NULL OR cleared_date > ?)`,
    )
    .get(accountId, start, to, to) as { money_in: number; money_out: number }
  const closing = roundMoney(running)
  const clearedBalance = roundMoney(
    (balancesBefore(db, start, nextDay(to)).get(accountId) ?? 0) - uncleared.money_in + uncleared.money_out,
  )
  return {
    account: mapMoneyAccount(account),
    from: effectiveFrom,
    to,
    opening,
    closing,
    clearedBalance,
    unclearedIn: roundMoney(uncleared.money_in),
    unclearedOut: roundMoney(uncleared.money_out),
    rows: ledgerRows,
    statements: statementsFor(db, accountId, start).filter(
      (row) => row.statementDate >= effectiveFrom && row.statementDate <= to,
    ),
  }
}

// ---------------------------------------------------------------- export

export function entriesBetween(db: Database.Database, from: string, to: string): MoneyEntry[] {
  const rows = db
    .prepare(`${ENTRY_SELECT} WHERE e.entry_date BETWEEN ? AND ? ORDER BY e.entry_date, e.id`)
    .all(from, to) as MoneyEntryRow[]
  return mapEntries(db, rows)
}
