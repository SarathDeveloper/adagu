import { Link } from 'react-router-dom'
import { ArrowDownLeft, ArrowRight, ArrowUpRight, BookOpen, Landmark, Wallet } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { DayBookDay } from '@shared/dayBook'
import { formatCurrency, formatDisplayDate } from '../../lib/format'

const STATUS_WORDS: Record<DayBookDay['status'], string> = {
  open: 'Open',
  closed: 'Closed',
  reopened: 'Reopened',
}

type Tone = 'default' | 'in' | 'out' | 'danger'

function MoneyTile({
  label,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  label: string
  value: number
  hint: string
  icon: LucideIcon
  tone: Tone
}) {
  return (
    <div className="card main-dash-kpi">
      <div className="main-dash-kpi-head">
        <span className="main-dash-kpi-label">{label}</span>
        <Icon className={`main-dash-kpi-icon money-strip-icon-${tone}`} size={18} strokeWidth={1.75} aria-hidden />
      </div>
      <span className={`main-dash-kpi-value money-strip-value-${tone}`}>{formatCurrency(value)}</span>
      <span className={`main-dash-kpi-hint${tone === 'danger' ? ' main-dash-kpi-hint-danger' : ''}`}>{hint}</span>
    </div>
  )
}

/** The biggest line of a money in/out breakdown, as a short hint. */
function biggest(lines: DayBookDay['moneyIn'], lead: string): string {
  const top = [...lines].sort((a, b) => b.amount - a.amount)[0]
  return top ? `${lead} ${top.label}` : 'Nothing yet'
}

/**
 * Today's Daily Ledger as a row under the dashboard cards: cash in the drawer,
 * bank balance, money in and money out. Shown only to people with Daily Ledger
 * access; `day` is null while it loads or if it could not be read.
 */
export function DashboardMoneyStrip({ day }: { day: DayBookDay | null }) {
  if (!day) return null

  if (!day.setupDone) {
    return (
      <section className="card money-strip-setup" aria-label="Today's money">
        <BookOpen size={18} strokeWidth={1.75} aria-hidden />
        <span>Set up the Daily Ledger to see today's cash and bank balances here.</span>
        <Link to="/day-book" className="money-strip-link">
          Set up <ArrowRight size={14} strokeWidth={2} aria-hidden />
        </Link>
      </section>
    )
  }

  const closed = day.status === 'closed'
  const cashLines = day.accounts.filter((line) => line.kind === 'cash')
  const bankLines = day.accounts.filter((line) => line.kind === 'bank')
  const bankTotal = bankLines.reduce((sum, line) => sum + line.closing, 0)
  const negativeCash = cashLines.some((line) => line.closing < 0)
  const cashDifference = cashLines.reduce((sum, line) => sum + (line.difference ?? 0), 0)

  let cashHint = `Started at ${formatCurrency(day.totals.cashOpening)}`
  if (negativeCash) cashHint = 'Below zero: record the cash that came in'
  else if (closed && cashDifference !== 0) {
    cashHint = `${formatCurrency(Math.abs(cashDifference))} ${cashDifference < 0 ? 'short' : 'excess'} at close`
  }

  return (
    <section className="money-strip" aria-label="Today's money">
      <div className="money-strip-head">
        <h2>Today's money</h2>
        <span className="money-strip-date">{formatDisplayDate(day.date)}</span>
        <span className={`money-strip-status money-strip-status-${day.status}`}>{STATUS_WORDS[day.status]}</span>
        <Link to="/day-book" className="money-strip-link">
          Open Daily Ledger <ArrowRight size={14} strokeWidth={2} aria-hidden />
        </Link>
      </div>
      <div className="money-strip-tiles">
        <MoneyTile
          label={closed ? 'Cash counted' : 'Cash in drawer'}
          value={day.totals.cashClosing}
          hint={cashHint}
          icon={Wallet}
          tone={negativeCash ? 'danger' : 'default'}
        />
        <MoneyTile
          label="Bank balance"
          value={bankTotal}
          hint={
            bankLines.length === 0
              ? 'No bank account yet'
              : bankLines.length === 1
                ? bankLines[0].name
                : `${bankLines.length} bank accounts`
          }
          icon={Landmark}
          tone="default"
        />
        <MoneyTile
          label="Money in today"
          value={day.totals.moneyIn}
          hint={biggest(day.moneyIn, 'Most from')}
          icon={ArrowDownLeft}
          tone="in"
        />
        <MoneyTile
          label="Money out today"
          value={day.totals.moneyOut}
          hint={biggest(day.moneyOut, 'Most on')}
          icon={ArrowUpRight}
          tone="out"
        />
      </div>
    </section>
  )
}
