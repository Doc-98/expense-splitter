import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, dayName, monthGrid, shortDay, today, wheelDays } from './dayWords'

describe('dayWords (black-box)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // Tuesday 29 Dec 2026 at local noon avoids DST/midnight boundaries.
    vi.setSystemTime(new Date(2026, 11, 29, 12, 0, 0))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('today', () => {
    it('returns the local calendar day as YYYY-MM-DD', () => {
      expect(today()).toBe('2026-12-29')
    })

    it('uses local date near midnight rather than UTC shift', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 0, 30, 0))
      expect(today()).toBe('2026-01-01')
    })
  })

  describe('addDays', () => {
    it('adds and subtracts across month, year and leap-year boundaries', () => {
      expect(addDays('2026-12-29', 1)).toBe('2026-12-30')
      expect(addDays('2026-12-29', -1)).toBe('2026-12-28')
      expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
      expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
      expect(addDays('2024-02-28', 1)).toBe('2024-02-29')
      expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    })
  })

  describe('shortDay', () => {
    it('formats a day in the current year without the year', () => {
      expect(shortDay('2026-12-23')).toBe('23 Dec')
    })

    it('includes the year when the day is not in the current year', () => {
      expect(shortDay('2025-12-23')).toBe('23 Dec 2025')
      expect(shortDay('2027-01-03')).toBe('3 Jan 2027')
    })
  })

  describe('dayName', () => {
    it('names today, yesterday and older dates as "Sat 26 Dec"', () => {
      expect(dayName('2026-12-29')).toBe('Today')
      expect(dayName('2026-12-28')).toBe('Yesterday')
      expect(dayName('2026-12-26')).toBe('Sat 26 Dec')
    })
  })

  describe('wheelDays', () => {
    it('lists 61 days oldest-first ending today by default', () => {
      const days = wheelDays('2026-12-29')
      expect(days).toHaveLength(61)
      expect(days[0]).toBe(addDays('2026-12-29', -60))
      expect(days.at(-1)).toBe('2026-12-29')
    })

    it('supports a custom back count', () => {
      const days = wheelDays('2026-12-29', 7)
      expect(days).toHaveLength(8)
      expect(days[0]).toBe('2026-12-22')
      expect(days.at(-1)).toBe('2026-12-29')
    })

    it('includes a chosen day older than the window, kept oldest-first without duplicates', () => {
      const days = wheelDays('2026-01-15', 10)
      expect(days[0]).toBe('2026-01-15')
      expect(days.at(-1)).toBe('2026-12-29')
      expect(days).toHaveLength(349)
      expect(new Set(days).size).toBe(days.length)
      for (let i = 1; i < days.length; i++) {
        expect(days[i]).toBe(addDays(days[i - 1], 1))
      }
    })

    it('includes a chosen future day, kept oldest-first without duplicates', () => {
      const days = wheelDays('2027-01-05', 5)
      expect(days[0]).toBe('2026-12-24')
      expect(days.at(-1)).toBe('2027-01-05')
      expect(days).toHaveLength(13)
      for (let i = 1; i < days.length; i++) {
        expect(days[i]).toBe(addDays(days[i - 1], 1))
      }
    })

    it('does not duplicate a chosen day already inside the window', () => {
      const days = wheelDays('2026-12-25', 10)
      expect(days).toHaveLength(11)
      expect(days.filter((d) => d === '2026-12-25')).toHaveLength(1)
    })
  })

  describe('monthGrid', () => {
    it('returns 42 slots starting on Monday with nulls outside the month (Dec 2026 starts Tuesday)', () => {
      const grid = monthGrid(2026, 11)
      expect(grid).toHaveLength(42)
      expect(grid[0]).toBeNull()
      expect(grid[1]).toBe('2026-12-01')
      expect(grid[31]).toBe('2026-12-31')
      expect(grid[32]).toBeNull()
      expect(grid.slice(32).every((d) => d === null)).toBe(true)
    })

    it('places the 1st at index 0 when the month begins on Monday (June 2026)', () => {
      const grid = monthGrid(2026, 5)
      expect(grid[0]).toBe('2026-06-01')
      expect(grid[29]).toBe('2026-06-30')
      expect(grid[30]).toBeNull()
    })

    it('places the 1st at index 6 when the month begins on Sunday (Nov 2026)', () => {
      const grid = monthGrid(2026, 10)
      expect(grid.slice(0, 6)).toEqual([null, null, null, null, null, null])
      expect(grid[6]).toBe('2026-11-01')
      expect(grid[35]).toBe('2026-11-30')
      expect(grid[36]).toBeNull()
    })

    it('handles leap and non-leap February accurately', () => {
      const leap = monthGrid(2024, 1)
      expect(leap).toContain('2024-02-29')
      expect(leap).not.toContain('2024-03-01')

      const common = monthGrid(2026, 1)
      expect(common).toContain('2026-02-28')
      expect(common).not.toContain('2026-02-29')
    })
  })
})
