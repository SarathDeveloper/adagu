import { useState } from 'react'
import { localTodayIso } from '@shared/localDate'
import type { DayBookSetupState, MoneyAccount } from '@shared/dayBook'
import { DateInput } from '../../components/DateInput'
import { PageHeader } from '../../components/PageHeader'
import { useToast } from '../../components/toastContext'
import { api } from '../../lib/api'
import { formatDisplayDate } from '../../lib/format'
import { AccountFormModal } from './AccountFormModal'
import { accountKindLabel } from './dayBookLabels'
import { refreshMoneyAccountOptions } from './moneyAccountChoice'

/**
 * One-time setup (admin): name the cash wallets and bank accounts, type what
 * each holds on the start date, and choose that date.
 */
export function DayBookSetupPanel({
  setup,
  onDone,
}: {
  setup: DayBookSetupState
  onDone: () => Promise<void>
}) {
  const { showToast } = useToast()
  const [accounts, setAccounts] = useState<MoneyAccount[]>(setup.accounts)
  const [openings, setOpenings] = useState<Record<number, string>>(() =>
    Object.fromEntries(setup.accounts.map((account) => [account.id, account.openingBalance ? String(account.openingBalance) : ''])),
  )
  const today = localTodayIso()
  const [startDate, setStartDate] = useState(today)
  const [adding, setAdding] = useState<'cash' | 'bank' | null>(null)
  const [editing, setEditing] = useState<MoneyAccount | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const active = accounts.filter((account) => account.isActive)
  const hasBank = active.some((account) => account.kind === 'bank')

  async function finish() {
    try {
      setBusy(true)
      setError(null)
      const openingBalances = active.map((account) => {
        const raw = (openings[account.id] ?? '').trim()
        const value = raw === '' ? 0 : Number(raw)
        if (!Number.isFinite(value)) throw new Error(`Enter a valid opening balance for ${account.name}`)
        return { accountId: account.id, openingBalance: value }
      })
      await api.setupDayBook({ startDate, openingBalances })
      refreshMoneyAccountOptions()
      showToast('Daily Ledger is ready', 'success')
      await onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not set up the Daily Ledger')
    } finally {
      setBusy(false)
    }
  }

  function upsert(saved: MoneyAccount) {
    setAccounts((rows) => {
      const exists = rows.some((row) => row.id === saved.id)
      return exists ? rows.map((row) => (row.id === saved.id ? saved : row)) : [...rows, saved]
    })
    setAdding(null)
    setEditing(null)
  }

  return (
    <div className="app-page day-book-setup">
      <PageHeader
        title="Set up the Daily Ledger"
        subtitle="Every loan paid out, every collection and every expense will be posted to one of these accounts."
      />
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      <section className="card padded">
        <h2 className="settings-section-title">1. Your cash wallets and bank accounts</h2>
        <p className="muted">
          Add each place the shop keeps money. UPI, card and bank payments go to a bank account; cash goes to a cash
          wallet. Type what each one holds at the start of the first day.
        </p>
        <div className="table-wrap">
          <table className="day-book-setup-table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Type</th>
                <th className="num">Opening balance</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {active.map((account) => (
                <tr key={account.id}>
                  <td>
                    <strong>{account.name}</strong>
                    {account.isDefault ? <span className="muted"> · default for cash</span> : null}
                    {account.bankName ? <div className="muted">{account.bankName}</div> : null}
                  </td>
                  <td>{accountKindLabel(account.kind)}</td>
                  <td className="num">
                    <input
                      className="input num day-book-amount-input"
                      type="number"
                      step="0.01"
                      value={openings[account.id] ?? ''}
                      placeholder="0"
                      aria-label={`Opening balance for ${account.name}`}
                      onChange={(e) => setOpenings((prev) => ({ ...prev, [account.id]: e.target.value }))}
                    />
                  </td>
                  <td className="num">
                    <button type="button" className="btn ghost btn-sm" onClick={() => setEditing(account)}>
                      Rename
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="form-inline-actions">
          <button type="button" className="btn secondary" onClick={() => setAdding('bank')}>
            Add bank account
          </button>
          <button type="button" className="btn ghost" onClick={() => setAdding('cash')}>
            Add cash wallet
          </button>
        </div>
        {!hasBank ? (
          <p className="money-account-problem">
            No bank account yet. UPI, card and bank payments will be refused until one is added.
          </p>
        ) : null}
      </section>
      <section className="card padded">
        <h2 className="settings-section-title">2. First day</h2>
        <p className="muted">
          The Daily Ledger starts on this date. It can be any day from {formatDisplayDate(setup.installedOn)} (when this
          update was installed) to today.
        </p>
        <div className="form-grid">
          <label>
            <span className="field-label">Start date</span>
            <DateInput
              className="input"
              value={startDate}
              min={setup.installedOn}
              max={today}
              onChange={(value) => setStartDate(value || today)}
              showIcon
            />
          </label>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void finish()}>
            {busy ? 'Starting…' : 'Start the Daily Ledger'}
          </button>
        </div>
      </section>
      {adding ? (
        <AccountFormModal
          defaultKind={adding}
          showOpening={false}
          onClose={() => setAdding(null)}
          onSaved={(saved) => {
            refreshMoneyAccountOptions()
            upsert(saved)
          }}
        />
      ) : null}
      {editing ? (
        <AccountFormModal
          account={editing}
          showOpening={false}
          onClose={() => setEditing(null)}
          onSaved={upsert}
        />
      ) : null}
    </div>
  )
}
