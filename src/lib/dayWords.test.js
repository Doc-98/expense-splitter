import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, dayName, monthGrid, shortDay, wheelDays } from './dayWords'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 29, 23, 30))
})
afterEach(() => vi.useRealTimers())

describe('days in words', () => {
  it('names the last two, and adds the year to another one', () => {
    expect(dayName('2026-12-29')).toBe('Today')
    expect(dayName('2026-12-28')).toBe('Yesterday')
    expect(dayName('2026-12-26')).toBe('Sat 26 Dec')
    expect(dayName('2026-12-30')).toBe('Wed 30 Dec')
    expect(shortDay('2025-02-03')).toBe('3 Feb 2025')
  })

  it('steps over the end of a month and the change of clocks', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30')
    expect(addDays('2026-10-26', -2)).toBe('2026-10-24')
  })

  it('lists sixty days back, further for an older or a later one', () => {
    const usual = wheelDays('2026-12-29')
    expect([usual.length, usual[0], usual.at(-1)]).toEqual([61, '2026-10-30', '2026-12-29'])
    expect(wheelDays('2026-09-01')[0]).toBe('2026-09-01')
    expect(wheelDays('2027-01-02').at(-1)).toBe('2027-01-02')
  })

  it('lays a month out from Monday, always in six weeks', () => {
    const december = monthGrid(2026, 11)
    expect(december).toHaveLength(42)
    expect(december.slice(0, 2)).toEqual([null, '2026-12-01'])
    expect(december.filter(Boolean)).toHaveLength(31)
    expect(monthGrid(2027, 1).slice(0, 1)).toEqual(['2027-02-01'])
  })
})
