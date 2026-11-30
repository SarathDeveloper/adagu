import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, FileSpreadsheet, Lock, Pencil, Plus, Printer, Trash2, Unlock } from 'lucide-react'
import { localTodayIso } from '@shared/localDate'
import { MONEY_CATEGORY_LABELS, type DayBookCategoryLine, type DayBookDay, type MoneyEntry } from '@shared/dayBook'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { DataTable } from '../../components/DataTable'
import { DateInput } from '../../components/DateInput'
import { LoadingState } from '../../components/LoadingState'
import { PageHeader } from '../../components/PageHeader'
import { StatCard } from '../../components/StatCard'
import { useToast } from '../../components/toastContext'
import { api } from '../../lib/api'
import { formatCurrency, formatDisplayDate, formatDisplayDateTime } from '../../lib/format'
import { useAuth } from '../auth/authContext'
import { PrintPreviewModal } from '../print/PrintPreviewModal'
import { printPreviewPaths } from '../print/printPreviewPaths'
import { AddEntryModal } from './AddEntryModal'
import { CloseDayModal } from './CloseDayModal'
import { useDayBookContext } from './dayBookContext'
import {
  addDays,
  dayStatusBadge,
  dayStatusLabel,
  differenceTone,
  formatDifference,
  moneyModeLabel,
} from './dayBookLabels'
import { ReopenDayModal } from './ReopenDayModal'

/** The daily cash book: balances per account, money in and out, and the close. */
export function DayBookDayPage() {
  const { setup } = useDayBookContext()
  const { isAdmin } = useAuth()
  const { showToast } = useToast()
  const [params, setParams] = useSearchParams()
  const today = localTodayIso()
  const startDate = setup.startDate ?? today
  const requested = params.get('date') ?? today
  const date = requested > today ? today : requested < startDate ? startDate : requested

  const [day, setDay] = useState<DayBookDay | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [accountFilter, setAccountFilter] = useState<number | 'all'>('all')
  const [modal, setModal] = useState<'add' | 'close' | 'reopen' | 'print' | null>(null)
  const [deleting, setDeleting] = useState<MoneyEntry | null>(null)
  const [editing, setEditing] = useState<MoneyEntry | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setError(null)
      setDay(await api.getDayBookDay(date))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load the day')
    }
  }, [date])

  useEffect(() => {
    let active = true
    api
      .getDayBookDay(date)
      .then((next) => {
        if (active) {
          setError(null)
          setDay(next)
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load the day')
      })
    return () => {
      active = false
    }
  }, [date])

  function goTo(next: string) {
    setDay(null)
    setParams(next === today ? {} : { date: next }, { replace: true })
  }

  const entries = useMemo(
    () =>
      (day?.entries ?? []).filter((entry) => accountFilter === 'all' || entry.accountId === accountFilter),
    [day, accountFilter],
  )

  async function removeEntry(entry: MoneyEntry) {
    try {
      setBusy(true)
      await api.deleteMoneyEntry(entry.id)
      showToast('Entry deleted', 'success')
      setDeleting(null)
      await load()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete the entry', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function exportExcel() {
    try {
      const saved = await api.downloadDayBookExcel(date, date)
      if (saved && saved !== 'download') showToast(`Saved to ${saved}`, 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed', 'error')
    }
  }

  const closed = day?.status === 'closed'
  // More cash went out than the book shows coming in: the cash came from
  // somewhere (the locker, the owner) that has not been recorded yet.
  const negativeWallets = (day?.accounts ?? []).filter((line) => line.kind === 'cash' && line.closing < -0.005)
  const hasCounterEntries = !closed && (day?.entries ?? []).some((entry) => entry.sourceType !== 'manual' && entry.category !== 'cash_adjustment')
  const cashDifference =
    day && closed
      ? day.accounts.reduce((sum, line) => sum + (line.difference ?? 0), 0)
      : null

  return (
    <div className="app-page day-book-page">
      <PageHeader
        title="Daily Ledger"
        subtitle="Every rupee that came in or went out today, by cash wallet and bank account."
        actions={
          <div className="page-header-actions">
            <button type="button" className="btn ghost" onClick={() => setModal('print')} disabled={!day}>
              <Printer size={16} aria-hidden /> Print
            </button>
            <button type="button" className="btn ghost" onClick={() => void exportExcel()} disabled={!day}>
              <FileSpreadsheet size={16} aria-hidden /> Excel
            </button>
            {day && !closed ? (
              <button type="button" className="btn secondary" onClick={() => setModal('add')}>
                <Plus size={16} aria-hidden /> Add entry
              </button>
            ) : null}
            {day && !closed ? (
              <button type="button" className="btn" onClick={() => setModal('close')}>
                <Lock size={16} aria-hidden /> Close day
              </button>
            ) : null}
            {day && closed && isAdmin ? (
              <button type="button" className="btn secondary" onClick={() => setModal('reopen')}>
                <Unlock size={16} aria-hidden /> Reopen
              </button>
            ) : null}
          </div>
        }
      />

      <div className="day-book-date-bar card padded">
        <button
          type="button"
          className="btn ghost btn-sm"
          aria-label="Previous day"
          disabled={date <= startDate}
          onClick={() => goTo(addDays(date, -1))}
        >
          <ChevronLeft size={18} aria-hidden />
        </button>
        <DateInput
          className="input day-book-date-input"
          value={date}
          min={startDate}
          max={today}
          ariaLabel="Daily Ledger date"
          onChange={(next) => goTo(next || today)}
          showIcon
        />
        <button
          type="button"
          className="btn ghost btn-sm"
          aria-label="Next day"
          disabled={date >= today}
          onClick={() => goTo(addDays(date, 1))}
        >
          <ChevronRight size={18} aria-hidden />
        </button>
        {date !== today ? (
          <button type="button" className="btn ghost btn-sm" onClick={() => goTo(today)}>
            Today
          </button>
        ) : null}
        {day ? <span className={dayStatusBadge(day.status)}>{dayStatusLabel(day.status)}</span> : null}
        {day?.closedAt && closed ? (
          <span className="muted day-book-status-note">
            Closed by {day.closedByName || '—'} · {formatDisplayDateTime(day.closedAt)}
          </span>
        ) : null}
        {day?.status === 'reopened' ? (
          <span className="muted day-book-status-note">
            Reopened by {day.reopenedByName || '—'}: {day.reopenReason}
          </span>
        ) : null}
      </div>

      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      {!day && !error ? <LoadingState rows={5} /> : null}

      {day ? (
        <>
          {negativeWallets.length > 0 ? (
            <p className="money-account-problem day-book-negative" role="alert">
              {negativeWallets.map((line) => `${line.name} is below zero (${formatCurrency(line.closing)})`).join('; ')}.
              {' '}More cash was paid out than the book shows coming in. Record where it came from, for example a
              transfer from the locker or owner cash in, before closing the day.
            </p>
          ) : null}
          <div className="stat-card-grid">
            <StatCard label="Cash at start" value={formatCurrency(day.totals.cashOpening)} />
            <StatCard label="Money in" value={formatCurrency(day.totals.moneyIn)} tone="success" />
            <StatCard label="Money out" value={formatCurrency(day.totals.moneyOut)} tone="danger" />
            <StatCard
              label={closed ? 'Cash counted' : 'Cash expected now'}
              value={formatCurrency(day.totals.cashClosing)}
              tone="brand"
            />
          </div>

          <DataTable
            header={
              <div className="day-book-section-head">
                <h2 className="settings-section-title">Balances</h2>
                {cashDifference !== null ? (
                  <span className={differenceTone(cashDifference)}>{formatDifference(cashDifference)}</span>
                ) : null}
              </div>
            }
          >
            <table className="day-book-balance-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th className="num">Opening</th>
                  <th className="num">In</th>
                  <th className="num">Out</th>
                  <th className="num">Closing</th>
                  {closed ? <th className="num">Counted</th> : null}
                </tr>
              </thead>
              <tbody>
                {day.accounts.map((line) => (
                  <tr key={line.accountId}>
                    <td>
                      <strong>{line.name}</strong>
                      <span className="muted"> · {line.kind === 'cash' ? 'Cash' : 'Bank'}</span>
                    </td>
                    <td className="num">{formatCurrency(line.opening)}</td>
                    <td className="num">{line.moneyIn ? formatCurrency(line.moneyIn) : '—'}</td>
                    <td className="num">{line.moneyOut ? formatCurrency(line.moneyOut) : '—'}</td>
                    <td className="num">
                      <strong>{formatCurrency(line.closing)}</strong>
                    </td>
                    {closed ? (
                      <td className={`num ${differenceTone(line.difference)}`}>
                        {line.counted === null ? '—' : formatDifference(line.difference)}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th>Total</th>
                  <th className="num">{formatCurrency(day.totals.opening)}</th>
                  <th className="num" />
                  <th className="num" />
                  <th className="num">{formatCurrency(day.totals.closing)}</th>
                  {closed ? <th /> : null}
                </tr>
              </tfoot>
            </table>
          </DataTable>

          <div className="day-book-split">
            <CategoryPanel title="Money in" lines={day.moneyIn} total={day.totals.moneyIn} tone="in" />
            <CategoryPanel title="Money out" lines={day.moneyOut} total={day.totals.moneyOut} tone="out" />
          </div>

          {day.modes.length > 0 || day.totals.transfers > 0 ? (
            <section className="card padded day-book-modes">
              {day.modes.map((line) => (
                <span key={line.mode}>
                  <strong>{moneyModeLabel(line.mode)}</strong> in {formatCurrency(line.moneyIn)} · out{' '}
                  {formatCurrency(line.moneyOut)}
                </span>
              ))}
              {day.totals.transfers > 0 ? (
                <span>
                  <strong>Moved between accounts</strong> {formatCurrency(day.totals.transfers)}
                </span>
              ) : null}
            </section>
          ) : null}

          <DataTable
            header={
              <div className="day-book-section-head">
                <h2 className="settings-section-title">Entries</h2>
                <select
                  className="input day-book-account-filter"
                  aria-label="Filter by account"
                  value={accountFilter}
                  onChange={(e) => setAccountFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                >
                  <option value="all">All accounts</option>
                  {day.accounts.map((line) => (
                    <option key={line.accountId} value={line.accountId}>
                      {line.name}
                    </option>
                  ))}
                </select>
              </div>
            }
          >
            {hasCounterEntries ? (
              <p className="muted day-book-counter-note">
                Loan and Gold Savings payments come from the counter windows. To change one (for example a UPI payment
                put in the wrong bank), undo it where it was taken, such as Dues → Undo last payment, and take it again.
              </p>
            ) : null}
            {entries.length === 0 ? (
              <p className="muted day-book-empty">No money moved {accountFilter === 'all' ? '' : 'in this account '}on this day.</p>
            ) : (
              <table className="day-book-entries-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Details</th>
                    <th>Account</th>
                    <th>Mode</th>
                    <th className="num">In</th>
                    <th className="num">Out</th>
                    <th>By</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <tr key={entry.id}>
                      <td>{MONEY_CATEGORY_LABELS[entry.category] ?? entry.category}</td>
                      <td>
                        {entry.description || entry.head || '—'}
                        {entry.reference ? <div className="muted">Ref {entry.reference}</div> : null}
                        {entry.note ? <div className="muted">{entry.note}</div> : null}
                        {entry.editedAt ? (
                          <div className="muted day-book-edited">
                            Edited by {entry.editedByName || '—'} · {formatDisplayDateTime(entry.editedAt)}
                          </div>
                        ) : null}
                      </td>
                      <td>{entry.accountName}</td>
                      <td>{moneyModeLabel(entry.mode)}</td>
                      <td className="num day-book-in">{entry.direction === 'in' ? formatCurrency(entry.amount) : ''}</td>
                      <td className="num day-book-out">
                        {entry.direction === 'out' ? formatCurrency(entry.amount) : ''}
                      </td>
                      <td className="muted">{entry.createdByName || '—'}</td>
                      <td className="num">
                        {entry.deletable ? (
                          <span className="day-book-row-actions">
                            <button
                              type="button"
                              className="btn ghost btn-sm"
                              aria-label="Edit entry"
                              onClick={() => setEditing(entry)}
                            >
                              <Pencil size={15} aria-hidden />
                            </button>
                            <button
                              type="button"
                              className="btn ghost btn-sm"
                              aria-label="Delete entry"
                              onClick={() => setDeleting(entry)}
                            >
                              <Trash2 size={15} aria-hidden />
                            </button>
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </DataTable>

          {day.events.length > 0 ? (
            <section className="card padded day-book-events">
              <h2 className="settings-section-title">Close history</h2>
              <ul>
                {day.events.map((event) => (
                  <li key={event.id}>
                    {event.action === 'close' ? 'Closed' : 'Reopened'} by {event.userName || '—'} ·{' '}
                    {formatDisplayDateTime(event.createdAt)}
                    {event.note ? ` · ${event.note}` : ''}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}

      {modal === 'add' && day ? (
        <AddEntryModal
          date={date}
          minDate={startDate}
          maxDate={today}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null)
            showToast('Entry saved', 'success')
            void load()
          }}
        />
      ) : null}
      {editing && day ? (
        <AddEntryModal
          date={date}
          minDate={startDate}
          maxDate={today}
          editing={{
            entry: editing,
            pair: editing.transferGroup
              ? day.entries.find((entry) => entry.transferGroup === editing.transferGroup && entry.id !== editing.id)
              : undefined,
          }}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            showToast('Entry updated', 'success')
            void load()
          }}
        />
      ) : null}
      {modal === 'close' && day ? (
        <CloseDayModal
          day={day}
          onClose={() => setModal(null)}
          onClosed={(next) => {
            setModal(null)
            setDay(next)
            showToast(`${formatDisplayDate(next.date)} closed`, 'success')
          }}
        />
      ) : null}
      {modal === 'reopen' ? (
        <ReopenDayModal
          date={date}
          onClose={() => setModal(null)}
          onReopened={(next) => {
            setModal(null)
            setDay(next)
            showToast(`${formatDisplayDate(next.date)} reopened`, 'success')
          }}
        />
      ) : null}
      {modal === 'print' ? (
        <PrintPreviewModal
          title={`Daily Ledger · ${formatDisplayDate(date)}`}
          path={printPreviewPaths.dayBook(date)}
          pdfFilename={`daily-ledger-${date}.pdf`}
          onClose={() => setModal(null)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title="Delete entry?"
          message={`Delete ${MONEY_CATEGORY_LABELS[deleting.category].toLowerCase()} of ${formatCurrency(deleting.amount)}${
            deleting.transferGroup ? ' (both sides of the transfer)' : ''
          }?`}
          confirmLabel="Delete"
          danger
          busy={busy}
          onConfirm={() => void removeEntry(deleting)}
          onCancel={() => setDeleting(null)}
        />
      ) : null}
    </div>
  )
}

function CategoryPanel({
  title,
  lines,
  total,
  tone,
}: {
  title: string
  lines: DayBookCategoryLine[]
  total: number
  tone: 'in' | 'out'
}) {
  return (
    <section className={`card padded day-book-category day-book-category--${tone}`}>
      <h2 className="settings-section-title">{title}</h2>
      {lines.length === 0 ? (
        <p className="muted">Nothing yet.</p>
      ) : (
        <dl>
          {lines.map((line) => (
            <div key={line.category}>
              <dt>
                {line.label}
                <span className="muted"> · {line.count}</span>
              </dt>
              <dd className="num">{formatCurrency(line.amount)}</dd>
            </div>
          ))}
          <div className="day-book-category-total">
            <dt>Total</dt>
            <dd className="num">{formatCurrency(total)}</dd>
          </div>
        </dl>
      )}
    </section>
  )
}
