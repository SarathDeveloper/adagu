import type { DayBookDayStatus, MoneyAccountKind } from '@shared/dayBook'
import { formatCurrency } from '../../lib/format'

const MODE_LABELS: Record<string, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  bank_transfer: 'Bank transfer',
  other: 'Other',
}

export function moneyModeLabel(mode: string): string {
  return MODE_LABELS[mode] ?? (mode ? mode.charAt(0).toUpperCase() + mode.slice(1) : '—')
}

export function accountKindLabel(kind: MoneyAccountKind): string {
  return kind === 'cash' ? 'Cash wallet' : 'Bank account'
}

export function dayStatusLabel(status: DayBookDayStatus): string {
  if (status === 'closed') return 'Closed'
  if (status === 'reopened') return 'Reopened'
  return 'Open'
}

/** Badge class for a day's status, reusing the shared `.badge` colours. */
export function dayStatusBadge(status: DayBookDayStatus): string {
  if (status === 'closed') return 'badge paid'
  if (status === 'reopened') return 'badge estimate'
  return 'badge draft'
}

/** Shift an ISO date by whole days. */
export function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function monthStartOf(iso: string): string {
  return `${iso.slice(0, 7)}-01`
}

export function formatDifference(value: number | null): string {
  if (value === null) return '—'
  if (Math.abs(value) < 0.005) return 'Tallies'
  return value > 0 ? `${formatCurrency(value)} excess` : `${formatCurrency(-value)} short`
}

export function differenceTone(value: number | null): string {
  if (value === null || Math.abs(value) < 0.005) return ''
  return value > 0 ? 'day-book-excess' : 'day-book-short'
}
