import { expect, test } from './fixtures/web-app'
import { sidebarLink } from './helpers/nav'
import { seedPledge } from './helpers/seed'

const SHOTS = process.env.DAY_BOOK_SHOTS

test('sets up the Daily Ledger, routes a UPI collection to a bank and closes the day', async ({ window }) => {
  await seedPledge(window)

  await sidebarLink(window, 'Daily Ledger').click()
  await expect(window.getByRole('heading', { name: 'Set up the Daily Ledger' })).toBeVisible()
  await window.getByLabel('Opening balance for Counter Cash').fill('50000')

  await window.getByRole('button', { name: 'Add bank account' }).click()
  const bankModal = window.getByRole('dialog', { name: 'Add bank account' })
  await bankModal.getByLabel('Name').fill('SBI Current')
  await bankModal.getByRole('button', { name: 'Save account' }).click()
  await expect(bankModal).toBeHidden()
  await window.getByRole('button', { name: 'Add bank account' }).click()
  const second = window.getByRole('dialog', { name: 'Add bank account' })
  await second.getByLabel('Name').fill('HDFC Savings')
  await second.getByRole('button', { name: 'Save account' }).click()
  await expect(second).toBeHidden()
  await window.getByLabel('Opening balance for SBI Current').fill('100000')
  if (SHOTS) await window.screenshot({ path: `${SHOTS}/1-setup.png`, fullPage: true })
  await window.getByRole('button', { name: 'Start the Daily Ledger' }).click()

  // The loan sanctioned before setup is already in the book: 50000 − 10000.
  await expect(window.getByRole('heading', { name: 'Daily Ledger', exact: true })).toBeVisible()
  const balances = window.locator('.day-book-balance-table')
  await expect(balances.getByRole('row', { name: /Counter Cash/ })).toContainText('40,000')

  // Collect interest by UPI: with two banks, the counter must choose one.
  await sidebarLink(window, 'Dues').click()
  await window.getByRole('button', { name: 'View' }).click()
  const drawer = window.getByRole('dialog', { name: 'E2E Customer' })
  await drawer.getByRole('button', { name: 'More' }).click()
  await drawer.getByRole('menuitem', { name: 'Collect interest', exact: true }).click()
  const collect = window.getByRole('dialog', { name: /Collect interest/ })
  await collect.getByLabel('Mode').selectOption('upi')
  await collect.getByLabel('Amount').fill('210')
  const record = collect.getByRole('button', { name: 'Record collection' })
  await expect(record).toBeDisabled()
  await collect.getByLabel('Paid into').selectOption({ label: 'HDFC Savings' })
  if (SHOTS) await window.screenshot({ path: `${SHOTS}/2-collect.png` })
  await record.click()
  const receipt = window.getByRole('dialog', { name: /Interest receipt/ })
  await receipt.getByRole('button', { name: 'Done' }).click()
  await window.keyboard.press('Escape')

  // An expense from the drawer.
  await sidebarLink(window, 'Daily Ledger').click()
  await window.getByRole('button', { name: 'Add entry' }).click()
  const entry = window.getByRole('dialog', { name: 'Add Daily Ledger entry' })
  await entry.getByLabel('Amount').fill('120')
  await entry.getByLabel('Expense head').fill('Tea & snacks')
  await entry.getByRole('button', { name: 'Save entry' }).click()
  await expect(entry).toBeHidden()

  await expect(balances.getByRole('row', { name: /HDFC Savings/ })).toContainText('210')
  await expect(balances.getByRole('row', { name: /Counter Cash/ })).toContainText('39,880')
  await expect(window.locator('.day-book-entries-table')).toContainText('Tea & snacks')

  // Correct the tea to ₹100: the drawer gets ₹20 back and the row says who changed it.
  const teaRow = window.locator('.day-book-entries-table tbody tr').filter({ hasText: 'Tea & snacks' })
  await teaRow.getByRole('button', { name: 'Edit entry' }).click()
  const edit = window.getByRole('dialog', { name: 'Edit Daily Ledger entry' })
  await edit.getByLabel('Amount').fill('100')
  await edit.getByRole('button', { name: 'Save entry' }).click()
  await expect(edit).toBeHidden()
  await expect(teaRow).toContainText('Edited by admin')
  await expect(balances.getByRole('row', { name: /Counter Cash/ })).toContainText('39,900')
  if (SHOTS) await window.screenshot({ path: `${SHOTS}/3-day.png`, fullPage: true })

  // Close with the drawer 100 short.
  await window.getByRole('button', { name: 'Close day' }).click()
  const close = window.getByRole('dialog', { name: /^Close / })
  await close.getByLabel('Counted cash in Counter Cash').fill('39800')
  await expect(close).toContainText('₹100 short')
  if (SHOTS) await window.screenshot({ path: `${SHOTS}/4-close.png` })
  await close.getByRole('button', { name: 'Close day' }).click()
  await expect(close).toBeHidden()
  await expect(window.locator('.day-book-date-bar')).toContainText('Closed')
  await expect(window.getByRole('button', { name: 'Add entry' })).toBeHidden()
  await expect(window.getByRole('button', { name: 'Reopen' })).toBeVisible()
  if (SHOTS) await window.screenshot({ path: `${SHOTS}/5-closed.png`, fullPage: true })
  // Money in/out leave the short out; the balance still shows it.
  await expect(window.locator('.day-book-category--out')).not.toContainText('Cash short')

  await window.getByRole('button', { name: 'Print' }).click()
  const preview = window.getByRole('dialog', { name: /Daily Ledger · / })
  const sheet = preview.frameLocator('iframe').locator('.day-book-print')
  await expect(sheet).toContainText('Counted by')
  await expect(sheet).toContainText('Tea & snacks')
  if (SHOTS) await window.screenshot({ path: `${SHOTS}/5b-print.png` })
  await preview.getByRole('button', { name: 'Close' }).click()
  await expect(preview).toBeHidden()

  await window.locator('.billing-chrome').getByRole('tab', { name: 'Accounts' }).click()
  await expect(window.getByRole('heading', { name: 'Accounts' })).toBeVisible()
  await expect(window.getByRole('row', { name: /Counter Cash/ })).toContainText('39,800')
  await window.getByRole('row', { name: /HDFC Savings/ }).getByRole('button', { name: 'Ledger' }).click()
  const ledger = window.getByRole('dialog', { name: 'HDFC Savings ledger' })
  await ledger.getByLabel('Seen on the bank statement').check()
  await expect(ledger.getByText('Cleared in bank')).toBeVisible()
  if (SHOTS) await window.screenshot({ path: `${SHOTS}/6-ledger.png` })
  await window.keyboard.press('Escape')

  await window.locator('.billing-chrome').getByRole('tab', { name: 'History' }).click()
  await expect(window.locator('.day-book-history-table')).toContainText('₹100 short')
  await expect(window.locator('.day-book-category--out')).toContainText('Tea & snacks')
  if (SHOTS) await window.screenshot({ path: `${SHOTS}/7-history.png`, fullPage: true })
})

test('each person can arrange the sidebar and it stays after reloading', async ({ window }) => {
  const navLabels = () => window.locator('.sidebar-nav .nav-link').allInnerTexts()
  const before = await navLabels()
  expect(before.indexOf('Daily Ledger')).toBeGreaterThan(1)

  await window.getByRole('button', { name: 'Arrange menu' }).click()
  const arrange = window.getByRole('dialog', { name: 'Arrange menu' })
  // Move Daily Ledger to the top with the arrows.
  for (let i = 0; i < before.indexOf('Daily Ledger'); i += 1) {
    await arrange.getByRole('button', { name: 'Move Daily Ledger up' }).click()
  }
  await expect(arrange.getByRole('button', { name: 'Move Daily Ledger up' })).toBeDisabled()
  await arrange.getByRole('button', { name: 'Save order' }).click()
  await expect(arrange).toBeHidden()
  await expect.poll(navLabels).toEqual(['Daily Ledger', ...before.filter((label) => label !== 'Daily Ledger')])

  await window.reload()
  await expect.poll(navLabels).toEqual(['Daily Ledger', ...before.filter((label) => label !== 'Daily Ledger')])

  await window.getByRole('button', { name: 'Arrange menu' }).click()
  await window.getByRole('button', { name: 'Reset to default' }).click()
  await window.getByRole('button', { name: 'Save order' }).click()
  await expect.poll(navLabels).toEqual(before)
})
