import { Router, type Request } from 'express'
import {
  bankStatementInputSchema,
  dayBookCloseSchema,
  dayBookReopenSchema,
  dayBookSetupSchema,
  manualMoneyEntrySchema,
  manualMoneyEntryUpdateSchema,
  moneyAccountInputSchema,
  moneyAccountUpdateSchema,
  moneyEntryClearSchema,
} from '@shared/schemas'
import { MONEY_CATEGORY_LABELS } from '@shared/dayBook'
import { localTodayIso } from '@shared/localDate'
import { isAdmin } from '../auth/middleware'
import { getDatabase } from '../db'
import {
  accountBalances,
  accountLedger,
  addManualEntry,
  addStatementBalance,
  closeDay,
  createMoneyAccount,
  dayBookDay,
  dayBookHistory,
  dayBookSetupState,
  deleteManualEntry,
  deleteMoneyAccount,
  deleteStatementBalance,
  entriesBetween,
  expenseHeads,
  expenseSummary,
  moneyAccountOptions,
  reopenDay,
  setEntryCleared,
  setupDayBook,
  updateManualEntry,
  updateMoneyAccount,
} from '../dayBook/dayBookService'
import { asyncHandler, HttpError, parseBody, parseIdParam, queryString } from '../lib/http'
import { buildXlsxBuffer } from '../lib/xlsxWorkbook'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function dateQuery(req: Request, key: string, fallback: string): string {
  const value = queryString(req.query, key)
  if (!value) return fallback
  if (!ISO_DATE.test(value)) throw new HttpError(400, `Invalid ${key} date`)
  return value
}

function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`
}

function requireAdmin(req: Request, message: string): void {
  if (!isAdmin(req)) throw new HttpError(403, message)
}

/** Account picker data for every counter window, open to any signed-in user. */
export const moneyAccountOptionsRouter = Router()

moneyAccountOptionsRouter.get(
  '/',
  asyncHandler((_req, res) => {
    res.json(moneyAccountOptions(getDatabase()))
  }),
)

const router = Router()

router.get(
  '/setup',
  asyncHandler((_req, res) => {
    res.json(dayBookSetupState(getDatabase()))
  }),
)

router.post(
  '/setup',
  asyncHandler((req, res) => {
    requireAdmin(req, 'Only an admin can set up the Daily Ledger')
    const input = parseBody(dayBookSetupSchema, req.body)
    const db = getDatabase()
    res.json(db.transaction(() => setupDayBook(db, input))())
  }),
)

router.get(
  '/accounts',
  asyncHandler((req, res) => {
    res.json(accountBalances(getDatabase(), dateQuery(req, 'asOf', localTodayIso())))
  }),
)

router.post(
  '/accounts',
  asyncHandler((req, res) => {
    requireAdmin(req, 'Only an admin can add money accounts')
    const input = parseBody(moneyAccountInputSchema, req.body)
    res.status(201).json(createMoneyAccount(getDatabase(), input))
  }),
)

router.put(
  '/accounts/:id',
  asyncHandler((req, res) => {
    requireAdmin(req, 'Only an admin can change money accounts')
    const id = parseIdParam(req.params.id)
    const input = parseBody(moneyAccountUpdateSchema, req.body)
    const db = getDatabase()
    res.json(db.transaction(() => updateMoneyAccount(db, id, input))())
  }),
)

router.delete(
  '/accounts/:id',
  asyncHandler((req, res) => {
    requireAdmin(req, 'Only an admin can delete money accounts')
    deleteMoneyAccount(getDatabase(), parseIdParam(req.params.id))
    res.status(204).end()
  }),
)

router.get(
  '/accounts/:id/ledger',
  asyncHandler((req, res) => {
    const today = localTodayIso()
    const to = dateQuery(req, 'to', today)
    const from = dateQuery(req, 'from', monthStart(to))
    if (from > to) throw new HttpError(400, 'From date must be on or before the to date')
    res.json(accountLedger(getDatabase(), parseIdParam(req.params.id), from, to))
  }),
)

router.post(
  '/accounts/:id/statements',
  asyncHandler((req, res) => {
    const input = parseBody(bankStatementInputSchema, req.body)
    res.status(201).json(addStatementBalance(getDatabase(), parseIdParam(req.params.id), input))
  }),
)

router.delete(
  '/statements/:id',
  asyncHandler((req, res) => {
    requireAdmin(req, 'Only an admin can delete a statement balance')
    deleteStatementBalance(getDatabase(), parseIdParam(req.params.id))
    res.status(204).end()
  }),
)

router.get(
  '/day',
  asyncHandler((req, res) => {
    res.json(dayBookDay(getDatabase(), dateQuery(req, 'date', localTodayIso())))
  }),
)

router.post(
  '/entries',
  asyncHandler((req, res) => {
    const input = parseBody(manualMoneyEntrySchema, req.body)
    const db = getDatabase()
    res.status(201).json(db.transaction(() => addManualEntry(db, input))())
  }),
)

router.put(
  '/entries/:id',
  asyncHandler((req, res) => {
    const id = parseIdParam(req.params.id)
    const input = parseBody(manualMoneyEntryUpdateSchema, req.body)
    const db = getDatabase()
    res.json(db.transaction(() => updateManualEntry(db, id, input))())
  }),
)

router.delete(
  '/entries/:id',
  asyncHandler((req, res) => {
    const db = getDatabase()
    const id = parseIdParam(req.params.id)
    db.transaction(() => deleteManualEntry(db, id))()
    res.status(204).end()
  }),
)

router.put(
  '/entries/:id/cleared',
  asyncHandler((req, res) => {
    const input = parseBody(moneyEntryClearSchema, req.body)
    res.json(setEntryCleared(getDatabase(), parseIdParam(req.params.id), input.clearedDate))
  }),
)

router.post(
  '/close',
  asyncHandler((req, res) => {
    const input = parseBody(dayBookCloseSchema, req.body)
    const db = getDatabase()
    res.json(db.transaction(() => closeDay(db, input))())
  }),
)

router.post(
  '/reopen',
  asyncHandler((req, res) => {
    requireAdmin(req, 'Only an admin can reopen a closed day')
    const input = parseBody(dayBookReopenSchema, req.body)
    const db = getDatabase()
    res.json(db.transaction(() => reopenDay(db, input))())
  }),
)

router.get(
  '/history',
  asyncHandler((req, res) => {
    const today = localTodayIso()
    const to = dateQuery(req, 'to', today)
    const from = dateQuery(req, 'from', monthStart(to))
    if (from > to) throw new HttpError(400, 'From date must be on or before the to date')
    res.json(dayBookHistory(getDatabase(), from, to))
  }),
)

router.get(
  '/expenses',
  asyncHandler((req, res) => {
    const today = localTodayIso()
    const to = dateQuery(req, 'to', today)
    const from = dateQuery(req, 'from', monthStart(to))
    if (from > to) throw new HttpError(400, 'From date must be on or before the to date')
    res.json(expenseSummary(getDatabase(), from, to))
  }),
)

router.get(
  '/expense-heads',
  asyncHandler((_req, res) => {
    res.json(expenseHeads(getDatabase()))
  }),
)

const MODE_WORDS: Record<string, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  bank_transfer: 'Bank',
  other: 'Other',
}

router.get(
  '/export',
  asyncHandler((req, res) => {
    const today = localTodayIso()
    const to = dateQuery(req, 'to', today)
    const from = dateQuery(req, 'from', to)
    if (from > to) throw new HttpError(400, 'From date must be on or before the to date')
    const db = getDatabase()
    const entries = entriesBetween(db, from, to)
    const history = dayBookHistory(db, from, to).reverse()
    const balances = accountBalances(db, to)
    const buffer = buildXlsxBuffer([
      {
        name: 'Entries',
        columns: [
          'Date',
          'Account',
          'Type',
          'Details',
          'Head',
          'Mode',
          'Reference',
          'In',
          'Out',
          'Cleared',
          'Note',
          'By',
          'Edited by',
        ],
        rows: entries.map((entry) => [
          entry.entryDate,
          entry.accountName,
          MONEY_CATEGORY_LABELS[entry.category] ?? entry.category,
          entry.description,
          entry.head,
          MODE_WORDS[entry.mode] ?? entry.mode,
          entry.reference,
          entry.direction === 'in' ? entry.amount : null,
          entry.direction === 'out' ? entry.amount : null,
          entry.clearedDate ?? '',
          entry.note,
          entry.createdByName,
          entry.editedAt ? `${entry.editedByName} ${entry.editedAt}` : '',
        ]),
      },
      {
        name: 'Days',
        columns: ['Date', 'Status', 'Money in', 'Money out', 'Cash short / excess', 'Closed by'],
        rows: history.map((row) => [
          row.date,
          row.status,
          row.moneyIn,
          row.moneyOut,
          row.cashDifference,
          row.closedByName,
        ]),
      },
      {
        name: 'Balances',
        columns: ['Account', 'Kind', `Balance on ${to}`, 'Cleared balance'],
        rows: balances.map((account) => [
          account.name,
          account.kind === 'cash' ? 'Cash wallet' : 'Bank account',
          account.balance,
          account.kind === 'bank' ? account.clearedBalance : null,
        ]),
      },
    ])
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    res.setHeader('Content-Disposition', `attachment; filename="daily-ledger-${from}-to-${to}.xlsx"`)
    res.send(buffer)
  }),
)

export default router
