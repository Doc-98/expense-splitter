// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  getPeriodRange,
  getMultiMonthRange,
  getStatsWindowStart,
  isViewCovered,
  filterByDateRange,
  sumDailyInRange,
  sumCategoryDailyInRange,
  monthlyFromDaily,
} from './timeRange'

const d = (y, m, day = 1, h = 0) => new Date(y, m - 1, day, h)

// Wednesday 18 March 2026, local time. Labels are locale-dependent, so only
// boundaries are asserted.
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(d(2026, 3, 18, 12))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('getPeriodRange', () => {
  it('week starts on Monday and ends exclusively the next Monday', () => {
    const { start, end } = getPeriodRange('week', 0)
    expect(start).toEqual(d(2026, 3, 16))
    expect(end).toEqual(d(2026, 3, 23))
  })

  it('treats Sunday as the last day of its week', () => {
    vi.setSystemTime(d(2026, 3, 22, 23))
    expect(getPeriodRange('week', 0).start).toEqual(d(2026, 3, 16))
    vi.setSystemTime(d(2026, 3, 23, 0))
    expect(getPeriodRange('week', 0).start).toEqual(d(2026, 3, 23))
  })

  it('week offsets move by whole weeks and can cross a year boundary', () => {
    expect(getPeriodRange('week', -1).start).toEqual(d(2026, 3, 9))
    expect(getPeriodRange('week', 1).start).toEqual(d(2026, 3, 23))
    const w = getPeriodRange('week', -11) // 29 Dec 2025 – 4 Jan 2026
    expect(w.start).toEqual(d(2025, 12, 29))
    expect(w.end).toEqual(d(2026, 1, 5))
    expect(w.yearLabel).toBe('2025–2026')
    expect(getPeriodRange('week', 0).yearLabel).toBe('2026')
  })

  it('month covers the first of the month up to the first of the next', () => {
    const { start, end } = getPeriodRange('month', 0)
    expect(start).toEqual(d(2026, 3, 1))
    expect(end).toEqual(d(2026, 4, 1))
  })

  it('month offsets roll over years in both directions', () => {
    expect(getPeriodRange('month', -3).start).toEqual(d(2025, 12, 1))
    expect(getPeriodRange('month', -3).end).toEqual(d(2026, 1, 1))
    expect(getPeriodRange('month', 10).start).toEqual(d(2027, 1, 1))
  })

  it('year spans January first to the next January first, with a plain year label', () => {
    const r = getPeriodRange('year', -1)
    expect(r.start).toEqual(d(2025, 1, 1))
    expect(r.end).toEqual(d(2026, 1, 1))
    expect(r.label).toBe('2025')
  })

  it('all (and anything unknown) has no boundaries', () => {
    expect(getPeriodRange('all', 0)).toEqual({ start: null, end: null, label: 'All time' })
    expect(getPeriodRange('bogus', 3).start).toBeNull()
  })

  it('handles the 31st when stepping months', () => {
    vi.setSystemTime(d(2026, 1, 31, 12))
    expect(getPeriodRange('month', 1).start).toEqual(d(2026, 2, 1))
  })
})

describe('getMultiMonthRange', () => {
  it('ends with the current month, inclusive', () => {
    const { start, end } = getMultiMonthRange(3, 0)
    expect(start).toEqual(d(2026, 1, 1))
    expect(end).toEqual(d(2026, 4, 1))
  })

  it('offsets move by whole windows and cross year boundaries', () => {
    const { start, end } = getMultiMonthRange(3, -1)
    expect(start).toEqual(d(2025, 10, 1))
    expect(end).toEqual(d(2026, 1, 1))
    expect(getMultiMonthRange(6, -2).start).toEqual(d(2024, 10, 1))
  })

  it('a 12-month window covers exactly twelve months', () => {
    const { start, end } = getMultiMonthRange(12, 0)
    expect(start).toEqual(d(2025, 4, 1))
    expect(end).toEqual(d(2026, 4, 1))
  })
})

describe('getStatsWindowStart', () => {
  it('is January 1st of the previous year', () => {
    expect(getStatsWindowStart(d(2026, 3, 18))).toEqual(d(2025, 1, 1))
    expect(getStatsWindowStart(d(2026, 1, 1))).toEqual(d(2025, 1, 1))
  })

  it('defaults to now', () => {
    expect(getStatsWindowStart()).toEqual(d(2025, 1, 1))
  })
})

describe('isViewCovered', () => {
  const windowStart = d(2025, 1, 1)

  it('all is never covered', () => {
    expect(isViewCovered('all', 0, windowStart)).toBe(false)
  })

  it('requires the previous period to be inside the window too', () => {
    expect(isViewCovered('month', -13, windowStart)).toBe(true) // Feb 2025, prev Jan 2025
    expect(isViewCovered('month', -14, windowStart)).toBe(false) // Jan 2025, prev Dec 2024
    expect(isViewCovered('year', 0, windowStart)).toBe(true)
    expect(isViewCovered('year', -1, windowStart)).toBe(false)
  })

  it('weeks are covered up to the window start', () => {
    expect(isViewCovered('week', 0, windowStart)).toBe(true)
    expect(isViewCovered('week', -70, windowStart)).toBe(false)
  })
})

describe('filterByDateRange', () => {
  const bills = [
    { id: 'in-start', created_at: d(2026, 3, 1).toISOString() },
    { id: 'in-last', created_at: d(2026, 3, 31, 23).toISOString() },
    { id: 'at-end', created_at: d(2026, 4, 1).toISOString() },
    { id: 'before', created_at: new Date(d(2026, 3, 1).getTime() - 1).toISOString() },
  ]
  const items = [
    { id: 'i1', bill_id: 'in-start' },
    { id: 'i2', bill_id: 'at-end' },
    { id: 'i3', bill_id: 'in-last' },
  ]
  const itemShares = [
    { item_id: 'i1', shares: 1 },
    { item_id: 'i2', shares: 1 },
    { item_id: 'i3', shares: 1 },
  ]

  it('start is inclusive, end is exclusive, and children follow their bills', () => {
    const out = filterByDateRange(bills, items, itemShares, d(2026, 3, 1), d(2026, 4, 1))
    expect(out.bills.map((b) => b.id)).toEqual(['in-start', 'in-last'])
    expect(out.items.map((i) => i.id)).toEqual(['i1', 'i3'])
    expect(out.itemShares.map((s) => s.item_id)).toEqual(['i1', 'i3'])
  })

  it('returns the inputs untouched when there are no bounds', () => {
    const out = filterByDateRange(bills, items, itemShares, null, null)
    expect(out.bills).toBe(bills)
    expect(out.items).toBe(items)
    expect(out.itemShares).toBe(itemShares)
  })

  it('supports a one-sided range', () => {
    expect(filterByDateRange(bills, items, itemShares, d(2026, 4, 1), null).bills.map((b) => b.id)).toEqual(['at-end'])
    expect(filterByDateRange(bills, items, itemShares, null, d(2026, 3, 1)).bills.map((b) => b.id)).toEqual(['before'])
  })
})

describe('sumDailyInRange', () => {
  const daily = {
    '2026-02-28': { paid: 5, consumed: 1 },
    '2026-03-01': { paid: 10.1, consumed: 4 },
    '2026-03-31': { paid: 0.2, consumed: 2 },
    '2026-04-01': { paid: 100, consumed: 100 },
  }

  it('includes the start day and excludes the end day', () => {
    expect(sumDailyInRange(daily, d(2026, 3, 1), d(2026, 4, 1))).toEqual({ paid: 10.3, consumed: 6 })
  })

  it('sums everything without bounds and tolerates missing data', () => {
    expect(sumDailyInRange(daily, null, null)).toEqual({ paid: 115.3, consumed: 107 })
    expect(sumDailyInRange(undefined, null, null)).toEqual({ paid: 0, consumed: 0 })
  })
})

describe('sumCategoryDailyInRange', () => {
  const daily = {
    '2026-03-01': { categories: { 'Eating out': 10, ' groceries ': 5 } },
    '2026-03-02': { categories: { 'eating out': 2.5 } },
    '2026-04-01': { categories: { 'Eating out': 99 } },
    '2026-03-03': {},
  }

  it('merges names case-insensitively keeping the first trimmed name, within range', () => {
    expect(sumCategoryDailyInRange(daily, d(2026, 3, 1), d(2026, 4, 1))).toEqual({
      'eating out': { name: 'Eating out', amount: 12.5 },
      groceries: { name: 'groceries', amount: 5 },
    })
  })

  it('returns an empty object for no data', () => {
    expect(sumCategoryDailyInRange(null, null, null)).toEqual({})
  })
})

describe('monthlyFromDaily', () => {
  it('sums paid per YYYY-MM', () => {
    expect(
      monthlyFromDaily({
        '2026-01-31': { paid: 1 },
        '2026-01-01': { paid: 2 },
        '2026-02-01': { paid: 4 },
      })
    ).toEqual({ '2026-01': 3, '2026-02': 4 })
    expect(monthlyFromDaily(undefined)).toEqual({})
  })
})
