import { describe, expect, it } from 'vitest'
import type { DayBookDay, MoneyAccount, MoneyAccountLedger, MoneyEntry } from '@shared/dayBook'
import { getDatabase } from '../../server/db'
import { setShopSetting } from '../../server/lib/settingsStore'
import {
  getTestAgent,
  skipPasswordChange,
  uniqueCustomerPhone,
  useFrozenToday,
  useIntegrationEnv,
} from './helpers/testEnv'

const TODAY = '2026-10-01'
const YESTERDAY = '2026-09-30'

interface EntryRow {
  entry_date: string
  account_id: number
  direction: 'in' | 'out'
  amount: number
  category: string
  source_type: string
}

function postings(category?: string): EntryRow[] {
  const db = getDatabase()
  return (
    category
      ? db.prepare(`SELECT * FROM money_entries WHERE category = ? ORDER BY id`).all(category)
      : db.prepare(`SELECT * FROM money_entries ORDER BY id`).all()
  ) as EntryRow[]
}

function counterCashId(): number {
  return (
    getDatabase().prepare(`SELECT id FROM money_accounts WHERE name = 'Counter Cash'`).get() as {
      id: number
    }
  ).id
}

async function createCustomer(name = 'Daily Ledger Customer'): Promise<number> {
  const res = await getTestAgent()
    .post('/api/customers')
    .send({ name, phone: uniqueCustomerPhone(), address: 'Salem' })
  expect(res.status).toBe(201)
  return res.body.id
}

async function createPledge(
  customerId: number,
  overrides: Record<string, unknown> = {},
): Promise<number> {
  const res = await getTestAgent()
    .post('/api/pledges')
    .send({
      customerId,
      pledgeDate: TODAY,
      assessedValue: 40000,
      loanAmount: 10000,
      charges: 200,
      interestPct: 2,
      repaymentDueDate: '2026-11-01',
      items: [
        {
          description: 'Chain',
          metal: 'Gold',
          purity: '22K',
          grossWeight: 8,
          netWeight: 8,
          pieces: 1,
        },
      ],
      ...overrides,
    })
  expect(res.status).toBe(201)
  return res.body.id
}

async function addBank(name: string): Promise<MoneyAccount> {
  const res = await getTestAgent()
    .post('/api/day-book/accounts')
    .send({ name, kind: 'bank', bankName: 'SBI', accountNumber: '1234' })
  expect(res.status).toBe(201)
  return res.body
}

async function setUp(startDate = TODAY, cashOpening = 50000, banks: MoneyAccount[] = []) {
  // Tests freeze "today"; pretend the update was installed a while back.
  setShopSetting(getDatabase(), 'day_book_installed_on', '2026-01-01')
  const res = await getTestAgent()
    .post('/api/day-book/setup')
    .send({
      startDate,
      openingBalances: [
        { accountId: counterCashId(), openingBalance: cashOpening },
        ...banks.map((bank) => ({ accountId: bank.id, openingBalance: 100000 })),
      ],
    })
  expect(res.status).toBe(200)
  expect(res.body.setupDone).toBe(true)
}

async function day(date = TODAY): Promise<DayBookDay> {
  const res = await getTestAgent().get(`/api/day-book/day?date=${date}`)
  expect(res.status).toBe(200)
  return res.body
}

describe('Daily Ledger', () => {
  useFrozenToday(TODAY)
  useIntegrationEnv()

  it('starts with a Counter Cash wallet and posts cash before setup', async () => {
    const options = await getTestAgent().get('/api/money-accounts')
    expect(options.status).toBe(200)
    expect(options.body.setupDone).toBe(false)
    expect(options.body.accounts).toEqual([
      expect.objectContaining({ name: 'Counter Cash', kind: 'cash', isDefault: true }),
    ])

    const pledgeId = await createPledge(await createCustomer())
    const sanction = await getTestAgent().post(`/api/pledges/${pledgeId}/sanction`).send({})
    expect(sanction.status).toBe(200)

    // A UPI collection with no bank account yet is taken, just not posted.
    const upi = await getTestAgent()
      .post(`/api/pledges/${pledgeId}/collect`)
      .send({ collectedDate: TODAY, amount: 100, mode: 'upi' })
    expect(upi.status).toBe(200)

    const loan = postings('adagu_loan')
    expect(loan).toHaveLength(1)
    expect(loan[0]).toMatchObject({ direction: 'out', amount: 9800, account_id: counterCashId() })
    expect(postings('adagu_collection')).toHaveLength(0)
  })

  it('routes every counter payment to the chosen account and balances the day', async () => {
    const sbi = await addBank('SBI Current')
    const hdfc = await addBank('HDFC Savings')
    await setUp(TODAY, 50000, [sbi, hdfc])

    const pledgeId = await createPledge(await createCustomer())
    expect(
      (
        await getTestAgent()
          .post(`/api/pledges/${pledgeId}/sanction`)
          .send({ payoutMode: 'cash' })
      ).status,
    ).toBe(200)

    // Two banks and no choice: the counter must say which one.
    const ambiguous = await getTestAgent()
      .post(`/api/pledges/${pledgeId}/collect`)
      .send({ collectedDate: TODAY, amount: 100, mode: 'upi' })
    expect(ambiguous.status).toBe(400)
    expect(ambiguous.body.error).toMatch(/which bank account/i)

    // Cash cannot be put in a bank account.
    const wrongKind = await getTestAgent()
      .post(`/api/pledges/${pledgeId}/collect`)
      .send({ collectedDate: TODAY, amount: 100, mode: 'cash', accountId: sbi.id })
    expect(wrongKind.status).toBe(400)

    const upi = await getTestAgent()
      .post(`/api/pledges/${pledgeId}/collect`)
      .send({ collectedDate: TODAY, amount: 150, mode: 'upi', accountId: hdfc.id })
    expect(upi.status).toBe(200)
    const cash = await getTestAgent()
      .post(`/api/pledges/${pledgeId}/collect`)
      .send({ collectedDate: TODAY, amount: 50, mode: 'cash' })
    expect(cash.status).toBe(200)

    const topup = await getTestAgent()
      .post(`/api/pledges/${pledgeId}/topup`)
      .send({ topupDate: TODAY, amount: 1000, payoutMode: 'bank_transfer', payoutAccountId: sbi.id })
    expect(topup.status).toBe(201)

    const expense = await getTestAgent()
      .post('/api/day-book/entries')
      .send({ entryDate: TODAY, kind: 'expense', accountId: counterCashId(), amount: 120, head: 'Tea & snacks' })
    expect(expense.status).toBe(201)

    const transfer = await getTestAgent()
      .post('/api/day-book/entries')
      .send({ entryDate: TODAY, kind: 'transfer', accountId: counterCashId(), toAccountId: sbi.id, amount: 5000 })
    expect(transfer.status).toBe(201)
    expect(transfer.body).toHaveLength(2)
    // A cash deposit leaves the drawer as cash and reaches the bank as a bank entry.
    const sides = transfer.body as { accountId: number; mode: string }[]
    expect(sides.find((side) => side.accountId === counterCashId())?.mode).toBe('cash')
    expect(sides.find((side) => side.accountId === sbi.id)?.mode).toBe('bank_transfer')

    const book = await day()
    const line = (id: number) => book.accounts.find((account) => account.accountId === id)!
    // 50000 − 9800 loan + 50 cash − 120 tea − 5000 to bank
    expect(line(counterCashId())).toMatchObject({ opening: 50000, closing: 35130 })
    // 100000 − 1000 extra loan + 5000 from cash
    expect(line(sbi.id)).toMatchObject({ opening: 100000, closing: 104000 })
    expect(line(hdfc.id)).toMatchObject({ opening: 100000, closing: 100150 })
    // Transfers move money between accounts; they are not money in or out.
    expect(book.totals.moneyIn).toBe(200)
    expect(book.totals.moneyOut).toBe(9800 + 1000 + 120)
    expect(book.moneyOut.map((row) => row.category)).toEqual(['adagu_loan', 'adagu_topup', 'expense'])
    expect(book.totals.transfers).toBe(5000)
    expect(book.modes.find((row) => row.mode === 'upi')?.moneyIn).toBe(150)
  })

  it('closes a day, carries the counted cash forward and locks the day', async () => {
    await setUp(YESTERDAY, 20000)
    const pledgeId = await createPledge(await createCustomer(), { pledgeDate: YESTERDAY })
    await getTestAgent().post(`/api/pledges/${pledgeId}/sanction`).send({})
    await getTestAgent()
      .post(`/api/pledges/${pledgeId}/collect`)
      .send({ collectedDate: YESTERDAY, amount: 200, mode: 'cash' })

    const before = await day(YESTERDAY)
    expect(before.accounts[0].closing).toBe(20000 - 9800 + 200)

    const missingCount = await getTestAgent()
      .post('/api/day-book/close')
      .send({ date: YESTERDAY, counts: [] })
    expect(missingCount.status).toBe(400)

    // The drawer is 100 short.
    const closed = await getTestAgent()
      .post('/api/day-book/close')
      .send({ date: YESTERDAY, counts: [{ accountId: counterCashId(), counted: 10300 }], note: 'Short' })
    expect(closed.status).toBe(200)
    expect(closed.body.status).toBe('closed')
    expect(closed.body.accounts[0]).toMatchObject({ counted: 10300, difference: -100, closing: 10300 })
    // The short changes the drawer balance but is not money spent.
    expect(closed.body.totals.moneyOut).toBe(9800)
    expect(closed.body.moneyOut.map((row: { category: string }) => row.category)).toEqual(['adagu_loan'])

    const today = await day(TODAY)
    expect(today.accounts.find((line) => line.accountId === counterCashId())?.opening).toBe(10300)

    // Nothing can land on the closed day any more.
    const late = await getTestAgent()
      .post(`/api/pledges/${pledgeId}/collect`)
      .send({ collectedDate: YESTERDAY, amount: 10, mode: 'cash' })
    expect(late.status).toBe(409)
    expect(late.body.error).toMatch(/closed/i)
    const undo = await getTestAgent().delete(`/api/pledges/${pledgeId}/payments/latest`)
    expect(undo.status).toBe(409)
    const backdated = await getTestAgent()
      .post('/api/day-book/entries')
      .send({ entryDate: YESTERDAY, kind: 'expense', accountId: counterCashId(), amount: 10, head: 'Other' })
    expect(backdated.status).toBe(409)

    const noReason = await getTestAgent().post('/api/day-book/reopen').send({ date: YESTERDAY, reason: '' })
    expect(noReason.status).toBe(400)
    const reopened = await getTestAgent()
      .post('/api/day-book/reopen')
      .send({ date: YESTERDAY, reason: 'Found the 100' })
    expect(reopened.status).toBe(200)
    expect(reopened.body.status).toBe('reopened')
    expect(postings('cash_adjustment')).toHaveLength(0)
    expect(reopened.body.events.map((event: { action: string }) => event.action)).toEqual(['close', 'reopen'])

    const undoAfter = await getTestAgent().delete(`/api/pledges/${pledgeId}/payments/latest`)
    expect(undoAfter.status).toBe(200)
    expect(postings('adagu_collection')).toHaveLength(0)
  })

  it('keeps reopening and account changes for admins, and the module behind its permission', async () => {
    await setUp(YESTERDAY, 1000)
    await getTestAgent()
      .post('/api/day-book/close')
      .send({ date: YESTERDAY, counts: [{ accountId: counterCashId(), counted: 1000 }] })

    for (const [username, features] of [
      ['counter', ['adagu']],
      ['accounts', ['daybook']],
    ] as const) {
      const created = await getTestAgent()
        .post('/api/users')
        .send({ username, password: 'staff123', role: 'staff', features })
      expect(created.status).toBe(201)
      skipPasswordChange(username)
    }

    await getTestAgent().post('/api/auth/logout')
    await getTestAgent().post('/api/auth/login').send({ username: 'counter', password: 'staff123' })
    expect((await getTestAgent().get('/api/day-book/day')).status).toBe(403)
    // Counter staff still need the account list for the picker.
    expect((await getTestAgent().get('/api/money-accounts')).status).toBe(200)

    await getTestAgent().post('/api/auth/logout')
    await getTestAgent().post('/api/auth/login').send({ username: 'accounts', password: 'staff123' })
    expect((await getTestAgent().get('/api/day-book/day')).status).toBe(200)
    const expense = await getTestAgent()
      .post('/api/day-book/entries')
      .send({ entryDate: TODAY, kind: 'expense', accountId: counterCashId(), amount: 40, head: 'Tea & snacks' })
    expect(expense.status).toBe(201)
    expect(expense.body[0].createdByName).toBe('accounts')
    expect(
      (await getTestAgent().post('/api/day-book/reopen').send({ date: YESTERDAY, reason: 'x' })).status,
    ).toBe(403)
    expect(
      (await getTestAgent().post('/api/day-book/accounts').send({ name: 'Locker', kind: 'cash' })).status,
    ).toBe(403)
  })

  it('posts Gold Savings collections and reverses them on the reversal day', async () => {
    await setUp(YESTERDAY, 0)
    const rate = await getTestAgent()
      .post('/api/metal-rates')
      .send({ effectiveDate: YESTERDAY, gold22k: 10000, gold24k: 11000, silverFine: 100 })
    expect(rate.status).toBe(200)
    const scheme = await getTestAgent().post('/api/gold-savings/schemes').send({
      name: 'Daily Ledger Scheme',
      monthlyAmount: 2000,
      durationMonths: 11,
      purity: '22K',
      goldRateSource: 'configured',
      bonusType: 'none',
      redemptionType: 'jewellery',
      allowEarlyClosure: true,
    })
    expect(scheme.status).toBe(201)
    const saverId = await createCustomer('Saver')
    const enrolled = await getTestAgent()
      .post('/api/gold-savings/accounts')
      .send({
        customerId: saverId,
        schemeId: scheme.body.id,
        enrollmentDate: YESTERDAY,
        firstInstallmentDate: YESTERDAY,
        termsAccepted: true,
        initialPayment: { amount: 2000, paymentDate: YESTERDAY, paymentMode: 'cash' },
      })
    expect(enrolled.status).toBe(201)
    expect(postings('gs_collection')).toEqual([
      expect.objectContaining({ entry_date: YESTERDAY, direction: 'in', amount: 2000 }),
    ])

    await getTestAgent()
      .post('/api/day-book/close')
      .send({ date: YESTERDAY, counts: [{ accountId: counterCashId(), counted: 2000 }] })

    const paymentId = enrolled.body.payments[0].id
    const reversed = await getTestAgent()
      .post(`/api/gold-savings/payments/${paymentId}/reverse`)
      .send({ reason: 'Wrong customer' })
    expect(reversed.status).toBe(200)
    // The closed day keeps its 2000; the money goes back out today.
    expect(postings('gs_reversal')).toEqual([
      expect.objectContaining({ entry_date: TODAY, direction: 'out', amount: 2000 }),
    ])
    expect((await day(YESTERDAY)).accounts[0].closing).toBe(2000)
    expect((await day(TODAY)).accounts[0].closing).toBe(0)
  })

  it('collects several Gold Savings installments as one line and reverses one of them', async () => {
    await setUp(TODAY, 0)
    await getTestAgent()
      .post('/api/metal-rates')
      .send({ effectiveDate: TODAY, gold22k: 10000, gold24k: 11000, silverFine: 100 })
    const scheme = await getTestAgent().post('/api/gold-savings/schemes').send({
      name: 'Batch Scheme',
      monthlyAmount: 1000,
      durationMonths: 11,
      purity: '22K',
      goldRateSource: 'configured',
      bonusType: 'none',
      redemptionType: 'jewellery',
    })
    const customerId = await createCustomer('Batch Saver')
    const enrolled = await getTestAgent().post('/api/gold-savings/accounts').send({
      customerId,
      schemeId: scheme.body.id,
      enrollmentDate: TODAY,
      firstInstallmentDate: TODAY,
      termsAccepted: true,
    })
    expect(enrolled.status).toBe(201)
    const batch = await getTestAgent().post('/api/gold-savings/payments').send({
      accountId: enrolled.body.account.id,
      paymentDate: TODAY,
      amount: 1000,
      installmentCount: 3,
      paymentMode: 'cash',
    })
    expect(batch.status, JSON.stringify(batch.body)).toBe(201)

    const lines = postings('gs_collection')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ amount: 3000, direction: 'in', source_type: 'gs_batch' })
    const book = await day()
    expect(book.entries.find((entry) => entry.category === 'gs_collection')?.description).toMatch(
      /Installments 1–3/,
    )

    const middle = batch.body.batchPayments[1].id
    const reversed = await getTestAgent()
      .post(`/api/gold-savings/payments/${middle}/reverse`)
      .send({ reason: 'Paid twice' })
    expect(reversed.status).toBe(200)
    expect(postings('gs_reversal')).toEqual([
      expect.objectContaining({ amount: 1000, direction: 'out', account_id: counterCashId() }),
    ])
    expect((await day()).accounts[0].closing).toBe(2000)
  })

  it('corrects a typed entry, stamps who changed it, and respects the lock', async () => {
    const sbi = await addBank('SBI Current')
    await setUp(YESTERDAY, 1000, [sbi])
    const tea = await getTestAgent()
      .post('/api/day-book/entries')
      .send({ entryDate: YESTERDAY, kind: 'expense', accountId: counterCashId(), amount: 120, head: 'Tea & snacks' })
    const deposit = await getTestAgent()
      .post('/api/day-book/entries')
      .send({ entryDate: TODAY, kind: 'transfer', accountId: counterCashId(), toAccountId: sbi.id, amount: 500 })
    expect(deposit.status).toBe(201)

    // A tick on the bank side is cleared once the amount changes.
    const bankSide = deposit.body.find((entry: MoneyEntry) => entry.direction === 'in')
    await getTestAgent().put(`/api/day-book/entries/${bankSide.id}/cleared`).send({ clearedDate: TODAY })

    const fixed = await getTestAgent()
      .put(`/api/day-book/entries/${deposit.body[0].id}`)
      .send({ entryDate: TODAY, accountId: counterCashId(), toAccountId: sbi.id, amount: 450 })
    expect(fixed.status).toBe(200)
    expect(fixed.body).toHaveLength(2)
    for (const side of fixed.body as MoneyEntry[]) {
      expect(side.amount).toBe(450)
      expect(side.editedByName).toBe('admin')
      expect(side.clearedDate).toBeNull()
    }

    // Moving the tea to the bank and to today.
    const moved = await getTestAgent()
      .put(`/api/day-book/entries/${tea.body[0].id}`)
      .send({ entryDate: TODAY, accountId: sbi.id, amount: 150, head: 'Tea & snacks' })
    expect(moved.status).toBe(200)
    expect(moved.body[0]).toMatchObject({ entryDate: TODAY, accountName: 'SBI Current', amount: 150, mode: 'bank_transfer' })
    const today = await day()
    expect(today.accounts.find((line) => line.accountId === sbi.id)?.closing).toBe(100000 + 450 - 150)

    // Counter postings cannot be edited here, and a closed day cannot be changed.
    await getTestAgent()
      .post('/api/day-book/close')
      .send({ date: YESTERDAY, counts: [{ accountId: counterCashId(), counted: 1000 }] })
    const back = await getTestAgent()
      .put(`/api/day-book/entries/${tea.body[0].id}`)
      .send({ entryDate: YESTERDAY, accountId: counterCashId(), amount: 150, head: 'Tea & snacks' })
    expect(back.status).toBe(409)
    const pledgeId = await createPledge(await createCustomer())
    await getTestAgent().post(`/api/pledges/${pledgeId}/sanction`).send({})
    const loanLine = (await day()).entries.find((entry) => entry.category === 'adagu_loan')!
    const counter = await getTestAgent()
      .put(`/api/day-book/entries/${loanLine.id}`)
      .send({ entryDate: TODAY, accountId: counterCashId(), amount: 1 })
    expect(counter.status).toBe(400)
  })

  it('posts an outside auction sale and the surplus handed back', async () => {
    const pledgeId = await createPledge(await createCustomer('Auctioned'), {
      pledgeDate: '2026-06-01',
      charges: 0,
      repaymentDueDate: '2026-07-01',
    })
    await getTestAgent().post(`/api/pledges/${pledgeId}/sanction`).send({})
    getDatabase().prepare('UPDATE pledges SET repayment_due_date = ? WHERE id = ?').run('2026-07-01', pledgeId)
    await getTestAgent().post(`/api/pledges/${pledgeId}/auction-notice`).send({ noticeDate: '2026-07-15' })
    const auction = await getTestAgent()
      .post(`/api/pledges/${pledgeId}/auction`)
      .send({ auctionDate: '2026-07-30', buyerType: 'outside', buyerName: 'Ravi', saleAmount: 15000 })
    expect(auction.status).toBe(200)
    expect(postings('adagu_auction_sale')).toEqual([
      expect.objectContaining({ direction: 'in', amount: 15000 }),
    ])

    const surplus = await getTestAgent()
      .post(`/api/pledges/${pledgeId}/auction-surplus-paid`)
      .send({ surplusPaidDate: '2026-08-02', mode: 'cash' })
    expect(surplus.status).toBe(200)
    const paid = postings('adagu_auction_surplus')
    expect(paid).toHaveLength(1)
    expect(paid[0].amount).toBe(surplus.body.surplusAmount)
  })

  it('matches bank entries against a statement', async () => {
    const sbi = await addBank('SBI Current')
    await setUp(TODAY, 0, [sbi])
    const pledgeId = await createPledge(await createCustomer())
    await getTestAgent().post(`/api/pledges/${pledgeId}/sanction`).send({ payoutMode: 'cash' })
    // One bank only: it is picked without asking.
    await getTestAgent().post(`/api/pledges/${pledgeId}/collect`).send({ collectedDate: TODAY, amount: 300, mode: 'upi' })
    await getTestAgent().post(`/api/pledges/${pledgeId}/collect`).send({ collectedDate: TODAY, amount: 200, mode: 'upi' })

    const ledger = (await getTestAgent().get(`/api/day-book/accounts/${sbi.id}/ledger?from=${TODAY}&to=${TODAY}`))
      .body as MoneyAccountLedger
    expect(ledger.closing).toBe(100500)
    expect(ledger.clearedBalance).toBe(100000)

    const first = ledger.rows[0] as MoneyEntry
    const cleared = await getTestAgent()
      .put(`/api/day-book/entries/${first.id}/cleared`)
      .send({ clearedDate: TODAY })
    expect(cleared.status).toBe(200)

    const statement = await getTestAgent()
      .post(`/api/day-book/accounts/${sbi.id}/statements`)
      .send({ statementDate: TODAY, balance: 100300 })
    expect(statement.status).toBe(201)
    expect(statement.body).toMatchObject({
      bookBalance: 100500,
      clearedBalance: 100300,
      difference: -200,
      clearedDifference: 0,
    })

    const cashId = (
      getDatabase().prepare(`SELECT id FROM money_entries WHERE category = 'adagu_loan'`).get() as {
        id: number
      }
    ).id
    const notBank = await getTestAgent().put(`/api/day-book/entries/${cashId}/cleared`).send({ clearedDate: TODAY })
    expect(notBank.status).toBe(400)
  })

  it('posts manual dues payments and removes them when the payment is deleted', async () => {
    await setUp(TODAY, 0)
    const customerId = await createCustomer('Old Due')
    const due = await getTestAgent()
      .post('/api/dues')
      .send({ customerId, entryDate: TODAY, kind: 'due', amount: 1000, note: 'Old balance' })
    expect(due.status).toBe(201)
    const pay = await getTestAgent()
      .post(`/api/dues/${due.body.id}/payment`)
      .send({ amount: 400, entryDate: TODAY, note: '', mode: 'cash' })
    expect(pay.status).toBe(200)
    expect(postings('due_collection')).toEqual([expect.objectContaining({ direction: 'in', amount: 400 })])

    const removed = await getTestAgent().delete(`/api/dues/${pay.body.id}`)
    expect(removed.status).toBe(204)
    expect(postings('due_collection')).toHaveLength(0)
  })

  it('takes old tickets typed in after go-live but keeps their money out of the book', async () => {
    await setUp(TODAY, 0)
    // A paper ticket from last month, entered now with its original date.
    const pledgeId = await createPledge(await createCustomer('Paper Ticket'), { pledgeDate: '2026-09-05' })
    const sanction = await getTestAgent().post(`/api/pledges/${pledgeId}/sanction`).send({})
    expect(sanction.status).toBe(200)
    const oldInterest = await getTestAgent()
      .post(`/api/pledges/${pledgeId}/collect`)
      .send({ collectedDate: '2026-09-20', amount: 200, mode: 'cash' })
    expect(oldInterest.status).toBe(200)
    expect(postings()).toEqual([])
    expect((await day()).accounts[0].closing).toBe(0)

    // Money taken today on that ticket is in the book as usual.
    const today = await getTestAgent()
      .post(`/api/pledges/${pledgeId}/collect`)
      .send({ collectedDate: TODAY, amount: 200, mode: 'cash' })
    expect(today.status).toBe(200)
    expect(postings('adagu_collection')).toEqual([expect.objectContaining({ entry_date: TODAY, amount: 200 })])

    // A typed Daily Ledger entry still cannot go before the start.
    const early = await getTestAgent()
      .post('/api/day-book/entries')
      .send({ entryDate: YESTERDAY, kind: 'expense', accountId: counterCashId(), amount: 10, head: 'Other' })
    expect(early.status).toBe(400)
  })

  it('refuses a start date before the install date and only deletes manual entries', async () => {
    setShopSetting(getDatabase(), 'day_book_installed_on', TODAY)
    const early = await getTestAgent().post('/api/day-book/setup').send({ startDate: YESTERDAY })
    expect(early.status).toBe(400)
    await setUp(TODAY, 0)

    const pledgeId = await createPledge(await createCustomer())
    await getTestAgent().post(`/api/pledges/${pledgeId}/sanction`).send({})
    const book = await day()
    const counter = book.entries.find((entry) => entry.category === 'adagu_loan')!
    expect(counter.deletable).toBe(false)
    expect((await getTestAgent().delete(`/api/day-book/entries/${counter.id}`)).status).toBe(400)

    const income = await getTestAgent()
      .post('/api/day-book/entries')
      .send({ entryDate: TODAY, kind: 'other_income', accountId: counterCashId(), amount: 75, head: 'Packet charges' })
    expect((await getTestAgent().delete(`/api/day-book/entries/${income.body[0].id}`)).status).toBe(204)

    const exported = await getTestAgent().get(`/api/day-book/export?from=${TODAY}&to=${TODAY}`)
    expect(exported.status).toBe(200)
    expect(exported.headers['content-type']).toMatch(/spreadsheetml/)
  })
})
