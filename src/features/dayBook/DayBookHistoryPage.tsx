import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileSpreadsheet } from 'lucide-react'
import { localTodayIso } from '@shared/localDate'
import type { DayBookExpenseSummary, DayBookHistoryRow } from '@shared/dayBook'
import { DataTable } from '../../components/DataTable'
import { DateInput } from '../../components/DateInput'
import { LoadingState } from '../../components/LoadingState'
import { PageHeader } from '../../components/PageHeader'
import { useToast } from '../../components/toastContext'
import { api } from '../../lib/api'
import { formatCurrency, formatDisplayDate } from '../../lib/format'
import { useDayBookContext } from './dayBookContext'
import {
  dayStatusBadge,
  dayStatusLabel,
  differenceTone,
  formatDifference,
  monthStartOf,
} from './dayBookLabels'

/** Every day in a range with its totals and close status, plus expenses by head. */
export function DayBookHistoryPage() {
  const { setup } = useDayBookContext()
  const navigate = useNavigate()
  const { showToast } = useToast()
  const today = localTodayIso()
  const startDate = setup.startDate ?? today
  const [from, setFrom] = useState(() => {
    const month = monthStartOf(today)
    return month < startDate ? startDate : month
  })
  const [to, setTo] = useState(today)
  const [rows, setRows] = useState<DayBookHistoryRow[] | null>(null)
  const [expenses, setExpenses] = useState<DayBookExpenseSummary | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    Promise.all([api.getDayBookHistory({ from, to }), api.getDayBookExpenses({ from, to })])
      .then(([history, summary]) => {
        if (!active) return
        setError(null)
        // Days before the start date are outside the book.
        setRows(history.filter((row) => row.date >= startDate))
        setExpenses(summary)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load history')
      })
    return () => {
      active = false
    }
  }, [from, to, startDate])

  async function exportExcel() {
    try {
      const saved = await api.downloadDayBookExcel(from, to)
      if (saved && saved !== 'download') showToast(`Saved to ${saved}`, 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed', 'error')
    }
  }

  const openDays = (rows ?? []).filter((row) => row.status !== 'closed' && row.date < today)
  const totalIn = (rows ?? []).reduce((sum, row) => sum + row.moneyIn, 0)
  const totalOut = (rows ?? []).reduce((sum, row) => sum + row.moneyOut, 0)
  const totalDiff = (rows ?? []).reduce((sum, row) => sum + (row.cashDifference ?? 0), 0)

  return (
    <div className="app-page day-book-page">
      <PageHeader
        title="History"
        subtitle="Closed days, cash short or excess, and where the money went."
        actions={
          <div className="page-header-actions">
            <button type="button" className="btn ghost" onClick={() => void exportExcel()}>
              <FileSpreadsheet size={16} aria-hidden /> Excel
            </button>
          </div>
        }
      />
      <section className="card padded">
        <div className="form-grid day-book-ledger-range">
          <label>
            <span className="field-label">From</span>
            <DateInput
              className="input"
              value={from}
              min={startDate}
              max={to}
              onChange={(value) => setFrom(value || startDate)}
            />
          </label>
          <label>
            <span className="field-label">To</span>
            <DateInput className="input" value={to} min={from} max={today} onChange={(value) => setTo(value || today)} />
          </label>
        </div>
      </section>
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      {!rows && !error ? <LoadingState rows={5} /> : null}
      {openDays.length > 0 ? (
        <p className="money-account-problem">
          {openDays.length === 1 ? '1 past day is' : `${openDays.length} past days are`} not closed yet.
        </p>
      ) : null}
      {rows ? (
        <DataTable>
          {rows.length === 0 ? (
            <p className="muted day-book-empty">No money moved in this period.</p>
          ) : (
            <table className="day-book-history-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Status</th>
                  <th className="num">Money in</th>
                  <th className="num">Money out</th>
                  <th className="num">Cash short / excess</th>
                  <th>Closed by</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.date}
                    className="day-book-clickable"
                    onClick={() => navigate(`/day-book?date=${row.date}`)}
                  >
                    <td>
                      <button
                        type="button"
                        className="day-book-link"
                        onClick={(e) => {
                          e.stopPropagation()
                          navigate(`/day-book?date=${row.date}`)
                        }}
                      >
                        {formatDisplayDate(row.date)}
                      </button>
                    </td>
                    <td>
                      <span className={dayStatusBadge(row.status)}>{dayStatusLabel(row.status)}</span>
                    </td>
                    <td className="num">{formatCurrency(row.moneyIn)}</td>
                    <td className="num">{formatCurrency(row.moneyOut)}</td>
                    <td className={`num ${differenceTone(row.cashDifference)}`}>
                      {row.cashDifference === null ? '—' : formatDifference(row.cashDifference)}
                    </td>
                    <td className="muted">{row.closedByName || '—'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th colSpan={2}>Total</th>
                  <th className="num">{formatCurrency(totalIn)}</th>
                  <th className="num">{formatCurrency(totalOut)}</th>
                  <th className={`num ${differenceTone(totalDiff)}`}>{formatDifference(totalDiff)}</th>
                  <th />
                </tr>
              </tfoot>
            </table>
          )}
        </DataTable>
      ) : null}
      {expenses ? (
        <section className="card padded day-book-category day-book-category--out">
          <h2 className="settings-section-title">Expenses by head</h2>
          {expenses.heads.length === 0 ? (
            <p className="muted">No expenses in this period.</p>
          ) : (
            <dl>
              {expenses.heads.map((line) => (
                <div key={line.head}>
                  <dt>
                    {line.head}
                    <span className="muted"> · {line.count}</span>
                  </dt>
                  <dd className="num">{formatCurrency(line.amount)}</dd>
                </div>
              ))}
              <div className="day-book-category-total">
                <dt>Total</dt>
                <dd className="num">{formatCurrency(expenses.total)}</dd>
              </div>
            </dl>
          )}
        </section>
      ) : null}
    </div>
  )
}
