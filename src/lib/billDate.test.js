// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { toDateInputValue, applyDateInputValue, formatShortDate, formatMonthLabel } from './billDate'

describe('toDateInputValue', () => {
  it('formats a timestamp as YYYY-MM-DD using local calendar components', () => {
    const d = new Date(2026, 2, 5, 14, 30) // March 5 2026, local time — month is 0-indexed
    expect(toDateInputValue(d.toISOString())).toBe('2026-03-05')
  })

  it('zero-pads single-digit month and day', () => {
    const d = new Date(2026, 0, 9) // Jan 9 2026
    expect(toDateInputValue(d.toISOString())).toBe('2026-01-09')
  })
})

describe('applyDateInputValue', () => {
  it('changes the calendar day while keeping the existing time-of-day', () => {
    const existing = new Date(2026, 2, 5, 14, 30, 15).toISOString()
    const updated = applyDateInputValue(existing, '2026-03-10')
    const d = new Date(updated)
    expect(d.getFullYear()).toBe(2026)
    expect(d.getMonth()).toBe(2)
    expect(d.getDate()).toBe(10)
    expect(d.getHours()).toBe(14)
    expect(d.getMinutes()).toBe(30)
    expect(d.getSeconds()).toBe(15)
  })

  it('round-trips through toDateInputValue for the same day', () => {
    const existing = new Date(2026, 5, 1, 9, 0).toISOString()
    const updated = applyDateInputValue(existing, '2026-06-01')
    expect(toDateInputValue(updated)).toBe('2026-06-01')
  })
})

describe('formatShortDate', () => {
  it('returns empty string for missing or invalid dates', () => {
    expect(formatShortDate('')).toBe('')
    expect(formatShortDate(null)).toBe('')
    expect(formatShortDate('not-a-date')).toBe('')
  })

  it('formats YYYY-MM-DD and ISO timestamps consistently with or without year', () => {
    const withYear = formatShortDate('2026-03-05')
    const withoutYear = formatShortDate('2026-03-05', { includeYear: false })
    expect(withYear).toContain('2026')
    expect(withoutYear).not.toContain('2026')
    expect(withYear).toMatch(/Mar.*5|5.*Mar/)
    expect(formatShortDate(new Date(2026, 2, 5, 14, 30).toISOString())).toBe(withYear)
  })
})

describe('formatMonthLabel', () => {
  it('formats YYYY-MM as full month and year', () => {
    const label = formatMonthLabel('2026-10')
    expect(label).toContain('2026')
    expect(label).toMatch(/October/i)
  })

  it('returns the input unchanged when invalid', () => {
    expect(formatMonthLabel('')).toBe('')
    expect(formatMonthLabel('bad')).toBe('bad')
  })
})
