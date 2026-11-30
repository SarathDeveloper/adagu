import { useCallback, useEffect, useState } from 'react'
import { Pencil, Plus, Star } from 'lucide-react'
import type { MoneyAccount, MoneyAccountBalance } from '@shared/dayBook'
import { DataTable } from '../../components/DataTable'
import { LoadingState } from '../../components/LoadingState'
import { PageHeader } from '../../components/PageHeader'
import { StatCard } from '../../components/StatCard'
import { useToast } from '../../components/toastContext'
import { api } from '../../lib/api'
import { formatCurrency, formatDisplayDate } from '../../lib/format'
import { useAuth } from '../auth/authContext'
import { AccountFormModal } from './AccountFormModal'
import { AccountLedgerDrawer } from './AccountLedgerDrawer'
import { useDayBookContext } from './dayBookContext'
import { accountKindLabel, differenceTone } from './dayBookLabels'
import { refreshMoneyAccountOptions } from './moneyAccountChoice'

/** Every cash wallet and bank account with today's balance. */
export function DayBookAccountsPage() {
  const { setup, reloadSetup } = useDayBookContext()
  const { isAdmin } = useAuth()
  const { showToast } = useToast()
  const [accounts, setAccounts] = useState<MoneyAccountBalance[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<MoneyAccount | null>(null)
  const [ledgerId, setLedgerId] = useState<number | null>(null)
  const [showInactive, setShowInactive] = useState(false)

  const load = useCallback(async () => {
    try {
      setError(null)
      setAccounts(await api.listMoneyAccountBalances())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load accounts')
    }
  }, [])

  useEffect(() => {
    let active = true
    api
      .listMoneyAccountBalances()
      .then((rows) => {
        if (active) setAccounts(rows)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load accounts')
      })
    return () => {
      active = false
    }
  }, [])

  async function change(account: MoneyAccount, input: { isActive?: boolean; isDefault?: boolean }) {
    try {
      await api.updateMoneyAccount(account.id, input)
      refreshMoneyAccountOptions()
      showToast('Account updated', 'success')
      await load()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update the account', 'error')
    }
  }

  const visible = (accounts ?? []).filter((account) => showInactive || account.isActive)
  const cashTotal = visible.filter((a) => a.kind === 'cash' && a.isActive).reduce((s, a) => s + a.balance, 0)
  const bankTotal = visible.filter((a) => a.kind === 'bank' && a.isActive).reduce((s, a) => s + a.balance, 0)
  const hasInactive = (accounts ?? []).some((account) => !account.isActive)

  return (
    <div className="app-page day-book-page">
      <PageHeader
        title="Accounts"
        subtitle={`Balances today. The Daily Ledger started on ${formatDisplayDate(setup.startDate ?? '')}.`}
        actions={
          isAdmin ? (
            <div className="page-header-actions">
              <button type="button" className="btn" onClick={() => setAdding(true)}>
                <Plus size={16} aria-hidden /> Add account
              </button>
            </div>
          ) : null
        }
      />
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      {!accounts && !error ? <LoadingState rows={4} /> : null}
      {accounts ? (
        <>
          <div className="stat-card-grid">
            <StatCard label="Cash in hand" value={formatCurrency(cashTotal)} />
            <StatCard label="In the banks" value={formatCurrency(bankTotal)} />
            <StatCard label="Total" value={formatCurrency(cashTotal + bankTotal)} tone="brand" />
          </div>
          <DataTable
            header={
              hasInactive ? (
                <div className="day-book-section-head">
                  <span />
                  <label className="day-book-toggle">
                    <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
                    Show turned-off accounts
                  </label>
                </div>
              ) : undefined
            }
          >
            <table className="day-book-accounts-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Type</th>
                  <th className="num">Balance</th>
                  <th className="num">Cleared in bank</th>
                  <th>Last statement</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {visible.map((account) => (
                  <tr key={account.id} className={account.isActive ? '' : 'day-book-inactive'}>
                    <td>
                      <button type="button" className="day-book-link" onClick={() => setLedgerId(account.id)}>
                        <strong>{account.name}</strong>
                      </button>
                      {account.isDefault ? <span className="badge paid day-book-default">Default cash</span> : null}
                      {!account.isActive ? <span className="badge cancelled day-book-default">Off</span> : null}
                      {account.bankName || account.accountNumber ? (
                        <div className="muted">
                          {[account.bankName, account.accountNumber && `A/c …${account.accountNumber}`, account.ifsc]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      ) : null}
                    </td>
                    <td>{accountKindLabel(account.kind)}</td>
                    <td className="num">
                      <strong>{formatCurrency(account.balance)}</strong>
                    </td>
                    <td className="num">{account.kind === 'bank' ? formatCurrency(account.clearedBalance) : '—'}</td>
                    <td>
                      {account.lastStatement ? (
                        <>
                          {formatDisplayDate(account.lastStatement.statementDate)} ·{' '}
                          {formatCurrency(account.lastStatement.balance)}
                          <div className={`muted ${differenceTone(account.lastStatement.clearedDifference)}`}>
                            {Math.abs(account.lastStatement.clearedDifference) < 0.005
                              ? 'Matches the cleared balance'
                              : `Differs by ${formatCurrency(account.lastStatement.clearedDifference)}`}
                          </div>
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="num day-book-row-actions">
                      <button type="button" className="btn ghost btn-sm" onClick={() => setLedgerId(account.id)}>
                        Ledger
                      </button>
                      {isAdmin ? (
                        <>
                          <button
                            type="button"
                            className="btn ghost btn-sm"
                            aria-label={`Edit ${account.name}`}
                            onClick={() => setEditing(account)}
                          >
                            <Pencil size={15} aria-hidden />
                          </button>
                          {account.kind === 'cash' && account.isActive && !account.isDefault ? (
                            <button
                              type="button"
                              className="btn ghost btn-sm"
                              title="Make this the default cash wallet"
                              aria-label={`Make ${account.name} the default cash wallet`}
                              onClick={() => void change(account, { isDefault: true })}
                            >
                              <Star size={15} aria-hidden />
                            </button>
                          ) : null}
                          {!account.isDefault ? (
                            <button
                              type="button"
                              className="btn ghost btn-sm"
                              onClick={() => void change(account, { isActive: !account.isActive })}
                            >
                              {account.isActive ? 'Turn off' : 'Turn on'}
                            </button>
                          ) : null}
                        </>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTable>
        </>
      ) : null}
      {adding ? (
        <AccountFormModal
          showOpening={!setup.hasClosedDays}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false)
            showToast('Account added', 'success')
            void load()
            void reloadSetup()
          }}
        />
      ) : null}
      {editing ? (
        <AccountFormModal
          account={editing}
          showOpening={!setup.hasClosedDays}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            showToast('Account saved', 'success')
            void load()
          }}
        />
      ) : null}
      {ledgerId !== null ? (
        <AccountLedgerDrawer
          accountId={ledgerId}
          onClose={() => {
            setLedgerId(null)
            void load()
          }}
        />
      ) : null}
    </div>
  )
}
