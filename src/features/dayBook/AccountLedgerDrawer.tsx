import { useCallback, useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { localTodayIso } from '@shared/localDate'
import { MONEY_CATEGORY_LABELS, type MoneyAccountLedger } from '@shared/dayBook'
import { DateInput } from '../../components/DateInput'
import { Drawer } from '../../components/Drawer'
import { LoadingState } from '../../components/LoadingState'
import { useToast } from '../../components/toastContext'
import { api } from '../../lib/api'
import { formatCurrency, formatDisplayDate } from '../../lib/format'
import { useAuth } from '../auth/authContext'
import { differenceTone, moneyModeLabel, monthStartOf } from './dayBookLabels'

/**
 * One account's running ledger. For a bank account each entry can be ticked
 * when it shows on the statement, and statement balances are compared with
 * the book.
 */
export function AccountLedgerDrawer({ accountId, onClose }: { accountId: number; onClose: () => void }) {
  const { isAdmin } = useAuth()
  const { showToast } = useToast()
  const today = localTodayIso()
  const [from, setFrom] = useState(monthStartOf(today))
  const [to, setTo] = useState(today)
  const [ledger, setLedger] = useState<MoneyAccountLedger | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [statementDate, setStatementDate] = useState(today)
  const [statementBalance, setStatementBalance] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setError(null)
      setLedger(await api.getMoneyAccountLedger(accountId, { from, to }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load the ledger')
    }
  }, [accountId, from, to])

  useEffect(() => {
    let active = true
    api
      .getMoneyAccountLedger(accountId, { from, to })
      .then((next) => {
        if (active) {
          setError(null)
          setLedger(next)
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load the ledger')
      })
    return () => {
      active = false
    }
  }, [accountId, from, to])

  const isBank = ledger?.account.kind === 'bank'

  async function toggleCleared(id: number, cleared: boolean, entryDate: string) {
    // Ticked today unless the entry is dated later (it cannot clear before it happened).
    const clearedDate = cleared ? (entryDate > today ? entryDate : today) : null
    setLedger((current) =>
      current
        ? { ...current, rows: current.rows.map((row) => (row.id === id ? { ...row, clearedDate } : row)) }
        : current,
    )
    try {
      await api.setMoneyEntryCleared(id, clearedDate)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update the entry', 'error')
    }
    await load()
  }

  async function addStatement() {
    const balance = Number(statementBalance)
    if (statementBalance.trim() === '' || !Number.isFinite(balance)) return
    try {
      setBusy(true)
      await api.addBankStatement(accountId, { statementDate, balance })
      setStatementBalance('')
      showToast('Statement balance saved', 'success')
      await load()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save the statement balance', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function removeStatement(id: number) {
    try {
      await api.deleteBankStatement(id)
      await load()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete the statement balance', 'error')
    }
  }

  return (
    <Drawer title={ledger ? `${ledger.account.name} ledger` : 'Ledger'} onClose={onClose} size="wide">
      <div className="day-book-ledger">
        <div className="form-grid day-book-ledger-range">
          <label>
            <span className="field-label">From</span>
            <DateInput className="input" value={from} max={to} onChange={(v) => setFrom(v || monthStartOf(today))} />
          </label>
          <label>
            <span className="field-label">To</span>
            <DateInput className="input" value={to} min={from} max={today} onChange={(v) => setTo(v || today)} />
          </label>
        </div>
        {error ? (
          <p className="error-banner" role="alert">
            {error}
          </p>
        ) : null}
        {!ledger && !error ? <LoadingState rows={5} /> : null}
        {ledger ? (
          <>
            <dl className="dues-detail-totals">
              <div>
                <dt>Opening {formatDisplayDate(ledger.from)}</dt>
                <dd className="num">{formatCurrency(ledger.opening)}</dd>
              </div>
              <div>
                <dt>Closing {formatDisplayDate(ledger.to)}</dt>
                <dd className="num">
                  <strong>{formatCurrency(ledger.closing)}</strong>
                </dd>
              </div>
              {isBank ? (
                <>
                  <div>
                    <dt>Cleared in bank</dt>
                    <dd className="num">{formatCurrency(ledger.clearedBalance)}</dd>
                  </div>
                  <div>
                    <dt>Not yet cleared</dt>
                    <dd className="num">
                      +{formatCurrency(ledger.unclearedIn)} / −{formatCurrency(ledger.unclearedOut)}
                    </dd>
                  </div>
                </>
              ) : null}
            </dl>

            <div className="table-wrap">
              {ledger.rows.length === 0 ? (
                <p className="muted day-book-empty">No entries in this period.</p>
              ) : (
                <table className="day-book-ledger-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Details</th>
                      <th>Mode</th>
                      <th className="num">In</th>
                      <th className="num">Out</th>
                      <th className="num">Balance</th>
                      {isBank ? <th>Cleared</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.rows.map((row) => (
                      <tr key={row.id}>
                        <td>{formatDisplayDate(row.entryDate)}</td>
                        <td>
                          <span className="muted">{MONEY_CATEGORY_LABELS[row.category]} · </span>
                          {row.description || row.head || '—'}
                          {row.reference ? <div className="muted">Ref {row.reference}</div> : null}
                        </td>
                        <td>{moneyModeLabel(row.mode)}</td>
                        <td className="num day-book-in">{row.direction === 'in' ? formatCurrency(row.amount) : ''}</td>
                        <td className="num day-book-out">{row.direction === 'out' ? formatCurrency(row.amount) : ''}</td>
                        <td className="num">{formatCurrency(row.balance)}</td>
                        {isBank ? (
                          <td>
                            <label className="day-book-toggle">
                              <input
                                type="checkbox"
                                checked={Boolean(row.clearedDate)}
                                aria-label="Seen on the bank statement"
                                onChange={(e) => void toggleCleared(row.id, e.target.checked, row.entryDate)}
                              />
                              {row.clearedDate ? formatDisplayDate(row.clearedDate) : ''}
                            </label>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {isBank ? (
              <section className="day-book-statements">
                <h3 className="settings-section-title">Bank statement check</h3>
                <p className="muted">
                  Type the balance from the bank statement or passbook. It is compared with the book balance and with
                  the entries ticked as cleared.
                </p>
                <div className="form-grid">
                  <label>
                    <span className="field-label">Statement date</span>
                    <DateInput className="input" value={statementDate} max={today} onChange={(v) => setStatementDate(v || today)} />
                  </label>
                  <label>
                    <span className="field-label">Statement balance</span>
                    <input
                      className="input num"
                      type="number"
                      step="0.01"
                      value={statementBalance}
                      onChange={(e) => setStatementBalance(e.target.value)}
                    />
                  </label>
                </div>
                <div className="form-inline-actions">
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={busy || statementBalance.trim() === ''}
                    onClick={() => void addStatement()}
                  >
                    Check balance
                  </button>
                </div>
                {ledger.statements.length > 0 ? (
                  <table className="day-book-ledger-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th className="num">Statement</th>
                        <th className="num">Book</th>
                        <th className="num">Cleared</th>
                        <th className="num">Difference</th>
                        {isAdmin ? <th aria-label="Actions" /> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.statements.map((row) => (
                        <tr key={row.id}>
                          <td>{formatDisplayDate(row.statementDate)}</td>
                          <td className="num">{formatCurrency(row.balance)}</td>
                          <td className="num">{formatCurrency(row.bookBalance)}</td>
                          <td className="num">{formatCurrency(row.clearedBalance)}</td>
                          <td className={`num ${differenceTone(row.clearedDifference)}`}>
                            {Math.abs(row.clearedDifference) < 0.005 ? 'Matches' : formatCurrency(row.clearedDifference)}
                          </td>
                          {isAdmin ? (
                            <td className="num">
                              <button
                                type="button"
                                className="btn ghost btn-sm"
                                aria-label="Delete statement balance"
                                onClick={() => void removeStatement(row.id)}
                              >
                                <Trash2 size={15} aria-hidden />
                              </button>
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </Drawer>
  )
}
