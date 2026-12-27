// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  amountOf,
  averageOf,
  buildSpendingViews,
  sliceAt,
  twinOf,
} from './spendingViews'

const localDate = (y, m, day, h = 12) => new Date(y, m - 1, day, h)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(localDate(2026, 2, 15))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('buildSpendingViews', () => {
  it('builds 7 daily columns for a week starting on Monday with ahead flags after today', () => {
    // 2026-02-15 is a Sunday; switch to Wednesday 2026-02-18.
    vi.setSystemTime(localDate(2026, 2, 18))
    const daily = {
      '2026-02-16': { total: 10, categories: { groceries: 10 } },
      '2026-02-18': { total: 5.5, categories: { dining: 5.5 } },
    }
    const views = buildSpendingViews(daily, { granularity: 'week', offset: 0 })

    expect(views.columns).toHaveLength(7)
    expect(views.columns[0].ahead).toBe(false)
    expect(views.columns[2].ahead).toBe(false)
    expect(views.columns[3].ahead).toBe(true)
    expect(views.columns[6].ahead).toBe(true)
    expect(views.lastColumn).toBe(2)
    expect(views.columns[0].total).toBe(10)
    expect(views.columns[1].total).toBe(0)
    expect(views.columns[2].total).toBe(5.5)
    expect(views.line[0].total).toBe(0)
    expect(views.line[1].total).toBe(10)
    expect(views.line[2].total).toBe(10)
    expect(views.line[3].total).toBe(15.5)
  })

  it('builds one column per day for a month and adds amounts in whole cents', () => {
    const daily = {
      '2026-02-01': { total: 3.33, categories: { groceries: 3.33 } },
      '2026-02-02': { total: 3.33, categories: { groceries: 3.33 } },
      '2026-02-03': { total: 0.1, categories: { rent: 0.1 } },
      '2026-02-04': { total: 0.2, categories: { rent: 0.2 } },
    }
    const views = buildSpendingViews(daily, { granularity: 'month', offset: 0 })

    expect(views.columns).toHaveLength(28)
    expect(views.lastColumn).toBe(14)
    expect(views.columns[14].ahead).toBe(false)
    expect(views.columns[15].ahead).toBe(true)
    expect(views.line[2].total).toBe(6.66)
    expect(views.line[2].categories.groceries).toBe(6.66)
    expect(views.line[4].total).toBe(6.96)
    expect(views.line[4].categories.rent).toBe(0.3)
  })

  it('includes a bill dated ahead inside the period in columns and running total', () => {
    const daily = {
      '2026-02-05': { total: 20, categories: { groceries: 20 } },
      '2026-02-22': { total: 80, categories: { rent: 80 } },
    }
    const views = buildSpendingViews(daily, { granularity: 'month', offset: 0 })

    expect(views.columns[21].total).toBe(80)
    expect(views.columns[21].ahead).toBe(true)
    expect(views.line[views.line.length - 1].total).toBe(100)
    expect(views.line.some((p) => p.total === 100)).toBe(true)
  })

  it('keeps a day spending drawn even when a later refund brings the category to zero or less', () => {
    const daily = {
      '2026-02-02': { total: 20, categories: { groceries: 20 } },
      '2026-02-10': { total: -25, categories: { groceries: -25 } },
    }
    const views = buildSpendingViews(daily, { granularity: 'month', offset: 0 })

    expect(views.columns[1].categories.groceries).toBe(20)
    expect(views.columns[9].categories.groceries).toBe(-25)
    expect(views.line[2].categories.groceries).toBe(20)
    expect(views.line[10].categories.groceries).toBe(-5)
  })

  it('builds one column per month for a year and returns null before when previous period is empty', () => {
    vi.setSystemTime(localDate(2026, 4, 15))
    const daily = {
      '2026-02-10': { total: 100, categories: { groceries: 100 } },
      '2026-03-10': { total: 200, categories: { groceries: 200 } },
      '2026-04-05': { total: 50, categories: { groceries: 50 } },
    }
    const views = buildSpendingViews(daily, { granularity: 'year', offset: 0 })

    expect(views.columns).toHaveLength(12)
    expect(views.columns[1].total).toBe(100)
    expect(views.columns[2].total).toBe(200)
    expect(views.columns[3].total).toBe(50)
    expect(views.columns[3].ahead).toBe(false)
    expect(views.columns[4].ahead).toBe(true)
    expect(views.lastColumn).toBe(3)
    expect(views.before).toBeNull()
  })

  it('builds all-time views by month with no comparison period', () => {
    const daily = {
      '2025-11-01': { total: 40, categories: { food: 40 } },
      '2026-01-15': { total: 60, categories: { food: 60 } },
      '2025-01-01': { total: 10, categories: { food: 10 } },
    }
    const views = buildSpendingViews(daily, { granularity: 'all', offset: 0 })

    expect(views.before).toBeNull()
    expect(views.columns.length).toBeGreaterThanOrEqual(14)
    expect(views.line[views.line.length - 1].total).toBe(110)
  })
})

describe('amountOf', () => {
  it('returns the total when no categories are picked and sums picked ones otherwise', () => {
    const point = { total: 12.33, categories: { groceries: 3.33, dining: 3.33, rent: 5.67 } }

    expect(amountOf(point, [])).toBe(12.33)
    expect(amountOf(point, ['groceries'])).toBe(3.33)
    expect(amountOf(point, ['groceries', 'dining'])).toBe(6.66)
    expect(amountOf(point, ['missing'])).toBe(0)
    expect(amountOf(point, ['groceries', 'missing'])).toBe(3.33)
  })
})

describe('twinOf', () => {
  it('compares March days with February, clamping 29-31 to Feb 28 in a non-leap year', () => {
    vi.setSystemTime(localDate(2026, 3, 31))
    const daily = {
      '2026-02-15': { total: 10, categories: { a: 10 } },
      '2026-02-28': { total: 25, categories: { a: 25 } },
      '2026-03-15': { total: 30, categories: { a: 30 } },
      '2026-03-31': { total: 5, categories: { a: 5 } },
    }
    const views = buildSpendingViews(daily, { granularity: 'month', offset: 0 })

    expect(twinOf(views, 15)?.total).toBe(10)
    expect(twinOf(views, 28)?.total).toBe(35)
    expect(twinOf(views, 29)?.total).toBe(35)
    expect(twinOf(views, 30)?.total).toBe(35)
    expect(twinOf(views, 31)?.total).toBe(35)
  })

  it('compares 1 March with 1 March across a leap year boundary', () => {
    vi.setSystemTime(localDate(2024, 3, 10))
    const daily = {
      '2023-02-28': { total: 100, categories: { a: 100 } },
      '2023-03-01': { total: 50, categories: { a: 50 } },
      '2024-02-29': { total: 20, categories: { a: 20 } },
      '2024-03-01': { total: 10, categories: { a: 10 } },
    }
    const views = buildSpendingViews(daily, { granularity: 'year', offset: 0 })
    const feb29Index = views.line.findIndex((p) => p.date && p.date.getMonth() === 1 && p.date.getDate() === 29)
    const mar01Index = views.line.findIndex((p) => p.date && p.date.getMonth() === 2 && p.date.getDate() === 1)

    expect(feb29Index).toBeGreaterThan(0)
    expect(mar01Index).toBeGreaterThan(feb29Index)
    expect(twinOf(views, feb29Index)?.total).toBe(100)
    expect(twinOf(views, mar01Index)?.total).toBe(150)
  })

  it('returns null when there is no previous period to compare with', () => {
    const views = buildSpendingViews({ '2026-02-01': { total: 10, categories: {} } }, { granularity: 'all', offset: 0 })
    expect(twinOf(views, 1)).toBeNull()
  })
})

describe('averageOf', () => {
  it('averages whole months from the first with a bill, excluding the ongoing month', () => {
    vi.setSystemTime(localDate(2026, 4, 15))
    const daily = {
      '2026-02-10': { total: 100, categories: { groceries: 60, dining: 40 } },
      '2026-03-10': { total: 200, categories: { groceries: 140, dining: 60 } },
      '2026-04-05': { total: 999, categories: { groceries: 999 } },
    }
    const views = buildSpendingViews(daily, { granularity: 'year', offset: 0 })

    expect(averageOf(views, [])).toBe(150)
    expect(averageOf(views, ['groceries'])).toBe(100)
    expect(averageOf(views, ['dining'])).toBe(50)
  })

  it('returns null when fewer than two whole months exist from the first bill', () => {
    vi.setSystemTime(localDate(2026, 4, 15))
    const daily = {
      '2026-03-10': { total: 200, categories: { groceries: 200 } },
      '2026-04-05': { total: 50, categories: { groceries: 50 } },
    }
    const views = buildSpendingViews(daily, { granularity: 'year', offset: 0 })

    expect(averageOf(views, [])).toBeNull()
  })

  it('returns null for daily granularities (week and month)', () => {
    const daily = {
      '2026-02-01': { total: 20, categories: { groceries: 20 } },
      '2026-02-02': { total: 40, categories: { groceries: 40 } },
    }
    expect(averageOf(buildSpendingViews(daily, { granularity: 'week', offset: 0 }), [])).toBeNull()
    expect(averageOf(buildSpendingViews(daily, { granularity: 'month', offset: 0 }), [])).toBeNull()
  })
})

describe('sliceAt', () => {
  const slices = [
    { key: 'a', amount: 50 },
    { key: 'b', amount: 25 },
    { key: 'c', amount: 25 },
  ]

  it('returns the slice key clockwise from 12 o clock inside the ring band', () => {
    expect(sliceAt(0, -108, slices, 100)).toBe('a')
    expect(sliceAt(108, 0, slices, 100)).toBe('a')
    expect(sliceAt(-50, 95, slices, 100)).toBe('b')
    expect(sliceAt(-50, -95, slices, 100)).toBe('c')
  })

  it('returns null in the hole, outside the ring, or in an empty gap', () => {
    expect(sliceAt(0, 0, slices, 100)).toBeNull()
    expect(sliceAt(50, 0, slices, 100)).toBeNull()
    expect(sliceAt(160, 0, slices, 100)).toBeNull()
    expect(sliceAt(-108, 0, [{ key: 'a', amount: 50 }], 100)).toBeNull()
    expect(sliceAt(0, -108, [], 0)).toBeNull()
  })

  it('ignores negative refund slices', () => {
    const withRefund = [
      { key: 'a', amount: 30 },
      { key: 'refund', amount: -10 },
    ]
    expect(sliceAt(108, 0, withRefund, 60)).toBe('a')
    expect(sliceAt(-108, 0, withRefund, 60)).toBeNull()
  })
})
