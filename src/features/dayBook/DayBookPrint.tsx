import { MONEY_CATEGORY_LABELS, type DayBookCategoryLine, type DayBookDay } from '@shared/dayBook'
import { formatCurrency, formatDisplayDate, formatDisplayDateTime } from '../../lib/format'
import { EMPTY_SHOP_DISPLAY, type ShopDisplayInfo } from '../print/mapShopDisplay'
import './DayBookPrint.css'

const MODE_WORDS: Record<string, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  bank_transfer: 'Bank',
  other: 'Other',
}

/** A4, black and white: the day's balances, totals and every entry. */
export function DayBookPrint({ day, shop }: { day: DayBookDay; shop?: ShopDisplayInfo }) {
  const shopInfo = shop ?? EMPTY_SHOP_DISPLAY
  const status =
    day.status === 'closed'
      ? `Closed by ${day.closedByName || '—'} · ${formatDisplayDateTime(day.closedAt)}`
      : day.status === 'reopened'
        ? 'Reopened · not closed again'
        : 'Not closed'

  return (
    <div className="day-book-print-root" data-print-root>
      <article className="day-book-print">
        <header className="day-book-print-header">
          <div>
            {shopInfo.name ? <h1>{shopInfo.name}</h1> : null}
            {shopInfo.addressLines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          <div className="day-book-print-title">
            <h2>Daily Ledger</h2>
            <p>{formatDisplayDate(day.date)}</p>
            <p>{status}</p>
          </div>
        </header>

        <table className="day-book-print-table">
          <thead>
            <tr>
              <th>Account</th>
              <th className="num">Opening</th>
              <th className="num">In</th>
              <th className="num">Out</th>
              <th className="num">Closing</th>
              <th className="num">Counted</th>
            </tr>
          </thead>
          <tbody>
            {day.accounts.map((line) => (
              <tr key={line.accountId}>
                <td>{line.name}</td>
                <td className="num">{formatCurrency(line.opening)}</td>
                <td className="num">{formatCurrency(line.moneyIn)}</td>
                <td className="num">{formatCurrency(line.moneyOut)}</td>
                <td className="num">{formatCurrency(line.closing)}</td>
                <td className="num">{line.counted === null ? '' : formatCurrency(line.counted)}</td>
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
              <th />
            </tr>
          </tfoot>
        </table>

        <div className="day-book-print-split">
          <Summary title="Money in" lines={day.moneyIn} total={day.totals.moneyIn} />
          <Summary title="Money out" lines={day.moneyOut} total={day.totals.moneyOut} />
        </div>

        <h3>Entries</h3>
        {day.entries.length === 0 ? (
          <p>No money moved on this day.</p>
        ) : (
          <table className="day-book-print-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Type</th>
                <th>Details</th>
                <th>Account</th>
                <th>Mode</th>
                <th className="num">In</th>
                <th className="num">Out</th>
              </tr>
            </thead>
            <tbody>
              {day.entries.map((entry, index) => (
                <tr key={entry.id}>
                  <td>{index + 1}</td>
                  <td>{MONEY_CATEGORY_LABELS[entry.category] ?? entry.category}</td>
                  <td>
                    {entry.description || entry.head}
                    {entry.reference ? ` · Ref ${entry.reference}` : ''}
                  </td>
                  <td>{entry.accountName}</td>
                  <td>{MODE_WORDS[entry.mode] ?? entry.mode}</td>
                  <td className="num">{entry.direction === 'in' ? formatCurrency(entry.amount) : ''}</td>
                  <td className="num">{entry.direction === 'out' ? formatCurrency(entry.amount) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {day.note ? <p className="day-book-print-note">Note: {day.note}</p> : null}
        <footer className="day-book-print-sign">
          <span>Counted by</span>
          <span>Checked by</span>
        </footer>
      </article>
    </div>
  )
}

function Summary({ title, lines, total }: { title: string; lines: DayBookCategoryLine[]; total: number }) {
  return (
    <section>
      <h3>{title}</h3>
      <table className="day-book-print-table">
        <tbody>
          {lines.map((line) => (
            <tr key={line.category}>
              <td>
                {line.label} ({line.count})
              </td>
              <td className="num">{formatCurrency(line.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>Total</th>
            <th className="num">{formatCurrency(total)}</th>
          </tr>
        </tfoot>
      </table>
    </section>
  )
}
