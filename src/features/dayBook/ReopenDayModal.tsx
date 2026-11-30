import { useState } from 'react'
import type { DayBookDay } from '@shared/dayBook'
import { Modal } from '../../components/Modal'
import { api } from '../../lib/api'
import { formatDisplayDate } from '../../lib/format'

/** Admin only: unlock a closed day so a correction can be made. */
export function ReopenDayModal({
  date,
  onClose,
  onReopened,
}: {
  date: string
  onClose: () => void
  onReopened: (next: DayBookDay) => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function reopen() {
    try {
      setBusy(true)
      setError(null)
      onReopened(await api.reopenDayBook({ date, reason: reason.trim() }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reopen the day')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={`Reopen ${formatDisplayDate(date)}`}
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
            className="btn danger"
            data-entry-save=""
            disabled={busy || reason.trim() === ''}
            onClick={() => void reopen()}
          >
            {busy ? 'Reopening…' : 'Reopen day'}
          </button>
        </div>
      }
    >
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      <p className="muted">
        Reopening removes the cash count and its short / excess entry, so entries on this day can be corrected. Close
        the day again afterwards. Your name and the reason are kept.
      </p>
      <div className="form-grid">
        <label className="full">
          <span className="field-label">Reason</span>
          <input
            className="input"
            value={reason}
            maxLength={500}
            autoFocus
            placeholder="e.g. A UPI payment was entered as cash"
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      </div>
    </Modal>
  )
}
