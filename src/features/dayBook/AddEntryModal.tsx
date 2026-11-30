import { useEffect, useMemo, useState } from 'react'
import { MANUAL_MONEY_KIND_LABELS, MANUAL_MONEY_KINDS, type ManualMoneyKind } from '@shared/dayBook'
import { DateInput } from '../../components/DateInput'
import { Modal } from '../../components/Modal'
import { api } from '../../lib/api'
import { useMoneyAccountOptions } from './moneyAccountChoice'

const KIND_HINTS: Record<ManualMoneyKind, string> = {
  expense: 'Money the shop spent: tea, salary, rent, electricity…',
  other_income: 'Money received that is not Adagu or Gold Savings.',
  owner_in: 'The owner puts money into the drawer or a bank account.',
  owner_out: 'The owner takes money home or for personal use.',
  transfer: 'Money moved between the shop’s own accounts, e.g. cash deposited in the bank.',
}

export function AddEntryModal({
  date,
  minDate,
  maxDate,
  onClose,
  onSaved,
}: {
  date: string
  minDate: string
  maxDate: string
  onClose: () => void
  onSaved: () => void
}) {
  const options = useMoneyAccountOptions()
  const accounts = useMemo(() => options?.accounts ?? [], [options])
  const [kind, setKind] = useState<ManualMoneyKind>('expense')
  const [entryDate, setEntryDate] = useState(date)
  const [picked, setPicked] = useState<number | undefined>(undefined)
  const [toPicked, setToPicked] = useState<number | undefined>(undefined)
  const [amount, setAmount] = useState('')
  const [head, setHead] = useState('')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [heads, setHeads] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    api
      .getExpenseHeads()
      .then((rows) => {
        if (active) setHeads(rows)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  const defaultCash = accounts.find((account) => account.isDefault) ?? accounts[0]
  const accountId = accounts.some((a) => a.id === picked) ? picked : defaultCash?.id
  const toAccountId = accounts.some((a) => a.id === toPicked && a.id !== accountId)
    ? toPicked
    : accounts.find((account) => account.id !== accountId)?.id
  const value = Number(amount)
  const needsHead = kind === 'expense'
  const canSave =
    !busy &&
    accountId !== undefined &&
    value > 0 &&
    (!needsHead || head.trim() !== '') &&
    (kind !== 'transfer' || (toAccountId !== undefined && toAccountId !== accountId))

  async function save() {
    if (accountId === undefined) return
    try {
      setBusy(true)
      setError(null)
      await api.addMoneyEntry({
        entryDate,
        kind,
        accountId,
        toAccountId: kind === 'transfer' ? toAccountId : undefined,
        amount: value,
        head: kind === 'expense' || kind === 'other_income' ? head.trim() : '',
        reference: reference.trim(),
        note: note.trim(),
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the entry')
    } finally {
      setBusy(false)
    }
  }

  const fromLabel =
    kind === 'transfer' ? 'From account' : kind === 'expense' || kind === 'owner_out' ? 'Paid from' : 'Paid into'

  return (
    <Modal
      title="Add Day Book entry"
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
            disabled={!canSave}
            onClick={() => void save()}
          >
            {busy ? 'Saving…' : 'Save entry'}
          </button>
        </div>
      }
    >
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      <div className="day-book-kind-picker" role="radiogroup" aria-label="Entry type">
        {MANUAL_MONEY_KINDS.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={kind === option}
            className={`day-book-kind${kind === option ? ' active' : ''}`}
            onClick={() => setKind(option)}
          >
            {MANUAL_MONEY_KIND_LABELS[option]}
          </button>
        ))}
      </div>
      <p className="muted">{KIND_HINTS[kind]}</p>
      <div className="form-grid">
        <label>
          <span className="field-label">Date</span>
          <DateInput
            className="input"
            value={entryDate}
            min={minDate}
            max={maxDate}
            onChange={(next) => setEntryDate(next || date)}
          />
        </label>
        <label>
          <span className="field-label">Amount</span>
          <input
            className="input num"
            type="number"
            min={0}
            step="0.01"
            value={amount}
            autoFocus
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          <span className="field-label">{fromLabel}</span>
          <select
            className="input"
            value={accountId ?? ''}
            onChange={(e) => setPicked(e.target.value ? Number(e.target.value) : undefined)}
          >
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
        </label>
        {kind === 'transfer' ? (
          <label>
            <span className="field-label">To account</span>
            <select
              className="input"
              value={toAccountId ?? ''}
              onChange={(e) => setToPicked(e.target.value ? Number(e.target.value) : undefined)}
            >
              {accounts
                .filter((account) => account.id !== accountId)
                .map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                  </option>
                ))}
            </select>
          </label>
        ) : null}
        {kind === 'expense' || kind === 'other_income' ? (
          <label>
            <span className="field-label">{kind === 'expense' ? 'Expense head' : 'Received for'}</span>
            <input
              className="input"
              value={head}
              maxLength={60}
              list={kind === 'expense' ? 'day-book-expense-heads' : undefined}
              placeholder={kind === 'expense' ? 'e.g. Tea & snacks' : 'e.g. Packet charges'}
              onChange={(e) => setHead(e.target.value)}
            />
            {kind === 'expense' ? (
              <datalist id="day-book-expense-heads">
                {heads.map((option) => (
                  <option key={option} value={option} />
                ))}
              </datalist>
            ) : null}
          </label>
        ) : null}
        <label>
          <span className="field-label">Reference</span>
          <input
            className="input"
            value={reference}
            maxLength={64}
            placeholder="Bill no., UTR…"
            onChange={(e) => setReference(e.target.value)}
          />
        </label>
        <label className="full">
          <span className="field-label">Note</span>
          <input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      {kind === 'transfer' && accounts.length < 2 ? (
        <p className="money-account-problem">Add a second account in Accounts to move money between them.</p>
      ) : null}
    </Modal>
  )
}
