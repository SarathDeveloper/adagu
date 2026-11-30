import { useState } from 'react'
import type { MoneyAccount, MoneyAccountKind } from '@shared/dayBook'
import { Modal } from '../../components/Modal'
import { api } from '../../lib/api'
import { refreshMoneyAccountOptions } from './moneyAccountChoice'

/** Add a cash wallet or bank account, or edit one (admin only). */
export function AccountFormModal({
  account,
  defaultKind = 'bank',
  showOpening,
  onClose,
  onSaved,
}: {
  account?: MoneyAccount
  defaultKind?: MoneyAccountKind
  /** Opening balance is only editable before any day is closed. */
  showOpening: boolean
  onClose: () => void
  onSaved: (account: MoneyAccount) => void
}) {
  const [kind, setKind] = useState<MoneyAccountKind>(account?.kind ?? defaultKind)
  const [name, setName] = useState(account?.name ?? '')
  const [bankName, setBankName] = useState(account?.bankName ?? '')
  const [accountNumber, setAccountNumber] = useState(account?.accountNumber ?? '')
  const [ifsc, setIfsc] = useState(account?.ifsc ?? '')
  const [opening, setOpening] = useState(account ? String(account.openingBalance) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    try {
      setBusy(true)
      setError(null)
      const openingBalance = opening.trim() === '' ? 0 : Number(opening)
      if (!Number.isFinite(openingBalance)) throw new Error('Enter a valid opening balance')
      const saved = account
        ? await api.updateMoneyAccount(account.id, {
            name: name.trim(),
            bankName,
            accountNumber,
            ifsc,
            ...(showOpening ? { openingBalance } : {}),
          })
        : await api.createMoneyAccount({
            name: name.trim(),
            kind,
            bankName,
            accountNumber,
            ifsc,
            openingBalance: showOpening ? openingBalance : 0,
          })
      refreshMoneyAccountOptions()
      onSaved(saved)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the account')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={account ? `Edit ${account.name}` : kind === 'cash' ? 'Add cash wallet' : 'Add bank account'}
      onClose={onClose}
      busy={busy}
      entry
      footer={
        <div className="modal-actions">
          <button type="button" className="btn secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn"
            data-entry-save=""
            title="Ctrl+S"
            disabled={busy || name.trim() === ''}
            onClick={() => void save()}
          >
            {busy ? 'Saving…' : 'Save account'}
          </button>
        </div>
      }
    >
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      <div className="form-grid">
        {account ? null : (
          <label className="full">
            <span className="field-label">Type</span>
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value as MoneyAccountKind)}>
              <option value="cash">Cash wallet (counter drawer, locker…)</option>
              <option value="bank">Bank account (UPI, card and bank payments)</option>
            </select>
          </label>
        )}
        <label className="full">
          <span className="field-label">Name</span>
          <input
            className="input"
            value={name}
            maxLength={60}
            autoFocus
            placeholder={kind === 'cash' ? 'e.g. Locker Cash' : 'e.g. SBI Current'}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {kind === 'bank' ? (
          <>
            <label>
              <span className="field-label">Bank</span>
              <input className="input" value={bankName} maxLength={80} onChange={(e) => setBankName(e.target.value)} />
            </label>
            <label>
              <span className="field-label">Account no. (last digits)</span>
              <input
                className="input"
                value={accountNumber}
                maxLength={40}
                onChange={(e) => setAccountNumber(e.target.value)}
              />
            </label>
            <label>
              <span className="field-label">IFSC</span>
              <input className="input" value={ifsc} maxLength={20} onChange={(e) => setIfsc(e.target.value.toUpperCase())} />
            </label>
          </>
        ) : null}
        {showOpening ? (
          <label>
            <span className="field-label">Opening balance</span>
            <input
              className="input num"
              type="number"
              step="0.01"
              value={opening}
              placeholder="0"
              onChange={(e) => setOpening(e.target.value)}
            />
          </label>
        ) : null}
      </div>
    </Modal>
  )
}
