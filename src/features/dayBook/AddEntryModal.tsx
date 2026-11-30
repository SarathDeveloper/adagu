import { useEffect, useMemo, useState } from 'react'
import {
  MANUAL_MONEY_KIND_LABELS,
  MANUAL_MONEY_KINDS,
  manualKindOf,
  type ManualMoneyKind,
  type MoneyEntry,
} from '@shared/dayBook'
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
  editing,
  onClose,
  onSaved,
}: {
  date: string
  minDate: string
  maxDate: string
  /** A typed entry to correct; for a transfer, `pair` is its other side. */
  editing?: { entry: MoneyEntry; pair?: MoneyEntry }
  onClose: () => void
  onSaved: () => void
}) {
  const options = useMoneyAccountOptions()
  const editFrom = editing
    ? editing.entry.direction === 'out' || !editing.pair
      ? editing.entry
      : editing.pair
    : undefined
  const editTo = editing?.pair ? (editFrom === editing.entry ? editing.pair : editing.entry) : undefined
  const accounts = useMemo(() => {
    const active = options?.accounts ?? []
    // An entry may sit on an account that has since been turned off.
    const extra = [editFrom, editTo]
      .filter((side): side is MoneyEntry => Boolean(side))
      .filter((side) => !active.some((account) => account.id === side.accountId))
      .map((side) => ({ id: side.accountId, name: side.accountName, kind: side.accountKind, isDefault: false }))
    return [...active, ...extra]
  }, [options, editFrom, editTo])
  const [kind, setKind] = useState<ManualMoneyKind>(
    (editing && manualKindOf(editing.entry.category)) || 'expense',
  )
  const [entryDate, setEntryDate] = useState(editing?.entry.entryDate ?? date)
  const [picked, setPicked] = useState<number | undefined>(editFrom?.accountId)
  const [toPicked, setToPicked] = useState<number | undefined>(editTo?.accountId)
  const [amount, setAmount] = useState(editing ? String(editing.entry.amount) : '')
  const [head, setHead] = useState(editing?.entry.head ?? '')
  const [reference, setReference] = useState(editing?.entry.reference ?? '')
  const [note, setNote] = useState(editing?.entry.note ?? '')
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
      const fields = {
        entryDate,
        accountId,
        toAccountId: kind === 'transfer' ? toAccountId : undefined,
        amount: value,
        head: kind === 'expense' || kind === 'other_income' ? head.trim() : '',
        reference: reference.trim(),
        note: note.trim(),
      }
      if (editing) await api.updateMoneyEntry(editing.entry.id, fields)
      else await api.addMoneyEntry({ ...fields, kind })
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
      title={editing ? 'Edit Daily Ledger entry' : 'Add Daily Ledger entry'}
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
        {MANUAL_MONEY_KINDS.filter((option) => !editing || option === kind).map((option) => (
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
