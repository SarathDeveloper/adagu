import { describe, expect, it } from 'vitest'
import { formatDisplayClock, formatDisplayDate } from '../../src/lib/format'

describe('formatDisplayDate', () => {
  it('formats ISO dates as day month year', () => {
    expect(formatDisplayDate('2026-09-22')).toBe('22 Sep 2026')
    expect(formatDisplayDate('2026-01-02')).toBe('2 Jan 2026')
  })
})

describe('formatDisplayClock', () => {
  it('formats HH:mm as 12-hour time', () => {
    expect(formatDisplayClock('21:00')).toBe('9:00 PM')
    expect(formatDisplayClock('09:05')).toBe('9:05 AM')
    expect(formatDisplayClock('00:00')).toBe('12:00 AM')
    expect(formatDisplayClock('12:00')).toBe('12:00 PM')
  })
})

describe('formatCurrency signs', () => {
  it('puts the minus sign before the rupee symbol', async () => {
    const { formatCurrency } = await import('../../src/lib/format')
    expect(formatCurrency(-100000)).toBe('-₹1,00,000')
    expect(formatCurrency(-0.5)).toBe('-₹0.50')
    expect(formatCurrency(0)).toBe('₹0')
    expect(formatCurrency(16406.5)).toBe('₹16,406.50')
  })
})
