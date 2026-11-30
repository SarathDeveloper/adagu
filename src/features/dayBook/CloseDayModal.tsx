import { useState } from 'react'
import type { DayBookDay } from '@shared/dayBook'
import { Modal } from '../../components/Modal'
import { api } from '../../lib/api'
import { formatCurrency, formatDisplayDate } from '../../lib/format'
import { differenceTone, formatDifference } from './dayBookLabels'

/** Count each cash wallet, see the short / excess, and lock the day. */
export function CloseDayModal({
  day,
  onClose,
  onClosed,
}: {
  day: DayBookDay
  onClose: () => void
  onClosed: (next: DayBookDay) => void
}) {
  const wallets = day.accounts.filter((line) => line.kind === 'cash')
  const [counts, setCounts] = useState<Record<number, string>>({})
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const parsed = wallets.map((wallet) => {
    const raw = (counts[wallet.accountId] ?? '').trim()
    const counted = raw === '' ? null : Number(raw)
    const valid = counted !== null && Number.isFinite(counted) && counted >= 0
    return {
      wallet,
      counted: valid ? counted : null,
      difference: valid ? Math.round((counted - wallet.closing) * 100) / 100 : null,
    }
  })
  const ready = parsed.every((row) => row.counted !== null)
  const totalDifference = parsed.reduce((sum, row) => sum + (row.difference ?? 0), 0)

  async function close() {
    try {
      setBusy(true)
      setError(null)
      const next = await api.closeDayBook({
        date: day.date,
        counts: parsed.map((row) => ({ accountId: row.wallet.accountId, counted: row.counted ?? 0 })),
        note: note.trim(),
      })
      onClosed(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not close the day')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={`Close ${formatDisplayDate(day.date)}`}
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
            disabled={busy || !ready}
            onClick={() => void close()}
          >
            {busy ? 'Closing…' : 'Close day'}
          </button>
        </div>
      }
    >
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      {wallets.some((wallet) => wallet.closing < -0.005) ? (
        <p className="money-account-problem" role="alert">
          The book shows less than zero in{' '}
          {wallets
            .filter((wallet) => wallet.closing < -0.005)
            .map((wallet) => wallet.name)
            .join(', ')}
          . Some cash came from somewhere that is not recorded (the locker, the owner). Add that entry first, or the
          close will show it as excess.
        </p>
      ) : null}
      <p className="muted">
        Count the cash in each wallet. Any short or excess is recorded, and tomorrow opens with the counted amount.
        Nobody can add or change money on this day after it is closed.
      </p>
      <div className="table-wrap">
        <table className="day-book-count-table">
          <thead>
            <tr>
              <th>Cash wallet</th>
              <th className="num">Expected</th>
              <th className="num">Counted</th>
              <th className="num">Short / excess</th>
            </tr>
          </thead>
          <tbody>
            {parsed.map(({ wallet, difference }, index) => (
              <tr key={wallet.accountId}>
                <td>{wallet.name}</td>
                <td className="num">{formatCurrency(wallet.closing)}</td>
                <td className="num">
                  <input
                    className="input num day-book-amount-input"
                    type="number"
                    min={0}
                    step="0.01"
                    autoFocus={index === 0}
                    aria-label={`Counted cash in ${wallet.name}`}
                    value={counts[wallet.accountId] ?? ''}
                    onChange={(e) => setCounts((prev) => ({ ...prev, [wallet.accountId]: e.target.value }))}
                  />
                </td>
                <td className={`num ${differenceTone(difference)}`}>{formatDifference(difference)}</td>
              </tr>
            ))}
          </tbody>
          {parsed.length > 1 ? (
            <tfoot>
              <tr>
                <th colSpan={3}>Total</th>
                <th className={`num ${differenceTone(ready ? totalDifference : null)}`}>
                  {ready ? formatDifference(totalDifference) : '—'}
                </th>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      <div className="form-grid">
        <label className="full">
          <span className="field-label">Note</span>
          <input
            className="input"
            value={note}
            maxLength={500}
            placeholder="e.g. 100 short, checked twice"
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      </div>
    </Modal>
  )
}
