// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildMonthStory, isMonthKey, lastMonthKey, monthName } from './monthStory'

const NOW = new Date(2026, 11, 25)
const CATEGORIES = [
  { key: 'groceries', name: 'Groceries', color: '#534195' },
  { key: 'eating out', name: 'Eating out', color: '#c77510' },
]
const day = (on, consumed, { group = 'g1', paid = 0, categories = { groceries: consumed } } = {}) => ({ day: on, group_id: group, paid, consumed, categories })
const payload = (days, extra) => ({
  groups: [
    { id: 'g1', name: 'Flat', currency_code: 'EUR', member_id: 'm1', balance: 0 },
    { id: 'g2', name: 'Tokyo', currency_code: 'JPY', member_id: 'm2', balance: 0 },
  ],
  categories: CATEGORIES,
  departed: [],
  days,
  ...extra,
})

describe('buildMonthStory', () => {
  it('is your own share, not what you fronted, compared with the month before', () => {
    const story = buildMonthStory(
      payload([day('2026-10-05', 10000), day('2026-11-02', 5000, { paid: 20000 }), day('2026-11-30', 2300)]),
      '2026-11',
      NOW
    )
    expect(story).toMatchObject({ name: 'November', ongoing: false, currency: 'EUR', share: 73, fronted: 200, days: 2 })
    expect(story.change).toEqual({ percent: -27, than: 'October' })
    expect(story.months.map((m) => [m.key, m.amount])).toEqual([['2026-10', 100], ['2026-11', 73]])
  })

  it('never compares a month still going on with a whole one', () => {
    const story = buildMonthStory(payload([day('2026-11-02', 5000), day('2026-12-02', 1000)]), '2026-12', NOW)
    expect(story).toMatchObject({ ongoing: true, change: null, share: 10 })
  })

  it('has no comparison when the month before was empty', () => {
    expect(buildMonthStory(payload([day('2026-11-02', 5000)]), '2026-11', NOW).change).toBeNull()
  })

  it('tells it in the currency of most days, and lists the others apart', () => {
    const days = [day('2026-11-01', 500), day('2026-11-02', 500), day('2026-11-03', 90000, { group: 'g2' })]
    const story = buildMonthStory(payload(days), '2026-11', NOW)
    expect(story).toMatchObject({ currency: 'EUR', share: 10 })
    expect(story.others).toEqual([{ code: 'JPY', share: 900 }])
  })

  it('puts the largest categories first', () => {
    const story = buildMonthStory(payload([day('2026-11-01', 900, { categories: { groceries: 300, 'eating out': 600 } })]), '2026-11', NOW)
    expect(story.categories.map((c) => [c.name, c.amount])).toEqual([['Eating out', 6], ['Groceries', 3]])
    expect(story.hasCategories).toBe(true)
  })

  it('is null for a month with no spending', () => {
    expect(buildMonthStory(payload([day('2026-10-01', 900)]), '2026-11', NOW)).toBeNull()
  })
})

describe('months', () => {
  it('reads and names them', () => {
    expect(isMonthKey('2026-11')).toBe(true)
    expect(isMonthKey('2026-13')).toBe(false)
    expect(isMonthKey(null)).toBe(false)
    expect(lastMonthKey(new Date(2027, 0, 3))).toBe('2026-12')
    expect(monthName('2026-12', new Date(2027, 0, 3))).toBe('December')
    expect(monthName('2025-03', NOW)).toMatch(/2025/)
  })
})
