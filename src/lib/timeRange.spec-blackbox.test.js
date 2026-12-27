// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getPeriodRange, periodOffset } from './timeRange'

const d = (y, m, day = 1, h = 12) => new Date(y, m - 1, day, h)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(d(2026, 3, 18))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('periodOffset', () => {
  it('computes week offsets starting on Monday across week and year boundaries', () => {
    expect(periodOffset('week', d(2026, 3, 16))).toBe(0)
    expect(periodOffset('week', d(2026, 3, 22))).toBe(0)
    expect(periodOffset('week', d(2026, 3, 15))).toBe(-1)
    expect(periodOffset('week', d(2026, 3, 23))).toBe(1)
    expect(periodOffset('week', d(2025, 12, 29))).toBe(-11)
  })

  it('computes month and year offsets including leap days', () => {
    expect(periodOffset('month', d(2026, 3, 1))).toBe(0)
    expect(periodOffset('month', d(2026, 2, 28))).toBe(-1)
    expect(periodOffset('month', d(2024, 2, 29))).toBe(-25)
    expect(periodOffset('month', d(2026, 4, 1))).toBe(1)

    expect(periodOffset('year', d(2026, 1, 1))).toBe(0)
    expect(periodOffset('year', d(2025, 12, 31))).toBe(-1)
    expect(periodOffset('year', d(2024, 2, 29))).toBe(-2)
    expect(periodOffset('year', d(2027, 1, 1))).toBe(1)
  })

  it('returns 0 for all-time granularity', () => {
    expect(periodOffset('all', d(2020, 6, 1))).toBe(0)
  })

  it('round-trips with getPeriodRange so the returned range always contains the date', () => {
    const samples = [d(2024, 2, 29), d(2025, 12, 31), d(2026, 1, 1), d(2026, 3, 16), d(2026, 3, 22), d(2026, 7, 4)]
    for (const granularity of ['week', 'month', 'year']) {
      for (const sample of samples) {
        const offset = periodOffset(granularity, sample)
        const { start, end } = getPeriodRange(granularity, offset)
        expect(sample.getTime()).toBeGreaterThanOrEqual(start.getTime())
        expect(sample.getTime()).toBeLessThan(end.getTime())
      }
    }
  })

  it('uses an exclusive end and gives a label for all time', () => {
    const week = getPeriodRange('week', 0)
    expect(week.start).toEqual(new Date(2026, 2, 16))
    expect(week.end).toEqual(new Date(2026, 2, 23))
    expect(getPeriodRange('all', 0).label).toBe('All time')
  })
})
