// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildMonthStory, isMonthKey, lastMonthKey } from './monthStory'

function makePayload(overrides = {}) {
  return {
    version: 1,
    time_zone: 'UTC',
    groups: [
      { id: 'flat', name: 'Flat', is_personal: false, currency_code: 'EUR', member_id: 'm1', balance: 0 },
      { id: 'me', name: 'Me', is_personal: true, currency_code: 'EUR', member_id: 'm2', balance: 0 },
    ],
    categories: [
      { key: 'food', name: 'Food', color: 'teal' },
      { key: 'rent', name: 'Rent', color: 'blue' },
      { key: 'fun', name: 'Fun', color: 'amber' },
      { key: 'travel', name: 'Travel', color: 'violet' },
      { key: 'health', name: 'Health', color: 'rose' },
      { key: 'other', name: 'Other', color: 'slate' },
      { key: 'uncategorized', name: 'Uncategorized', color: null },
    ],
    days: [],
    departed: [],
    ...overrides,
  }
}

describe('isMonthKey and lastMonthKey (motion-and-polish brief)', () => {
  it('validates YYYY-MM month keys', () => {
    expect(isMonthKey('2026-01')).toBe(true)
    expect(isMonthKey('2026-11')).toBe(true)
    expect(isMonthKey('2026-12')).toBe(true)

    expect(isMonthKey('2026-00')).toBe(false)
    expect(isMonthKey('2026-13')).toBe(false)
    expect(isMonthKey('26-11')).toBe(false)
    expect(isMonthKey('2026-1')).toBe(false)
    expect(isMonthKey('2026-11-01')).toBe(false)
    expect(isMonthKey('')).toBe(false)
    expect(isMonthKey(null)).toBe(false)
    expect(isMonthKey(undefined)).toBe(false)
  })

  it('returns the previous month key including year rollover', () => {
    expect(lastMonthKey(new Date(2026, 10, 5, 12))).toBe('2026-10')
    expect(lastMonthKey(new Date(2026, 0, 1, 12))).toBe('2025-12')
    expect(lastMonthKey(new Date(2026, 2, 31, 12))).toBe('2026-02')
  })
})

describe('buildMonthStory (motion-and-polish brief)', () => {
  it('returns null when nothing was spent (consumed) even if you fronted money', () => {
    const payload = makePayload({
      days: [{ day: '2026-11-05', group_id: 'flat', paid: 10000, consumed: 0, categories: {} }],
    })
    expect(buildMonthStory(payload, '2026-11', new Date(2026, 11, 2))).toBeNull()
    expect(buildMonthStory(makePayload(), '2026-11', new Date(2026, 11, 2))).toBeNull()
  })

  it('reports own consumed share separately from fronted amount, in units', () => {
    const payload = makePayload({
      days: [
        { day: '2026-11-01', group_id: 'flat', paid: 50000, consumed: 20000, categories: { rent: 20000 } },
        { day: '2026-11-30', group_id: 'me', paid: 10186, consumed: 10186, categories: { food: 10186 } },
        // Outside month boundaries: must be excluded
        { day: '2026-10-31', group_id: 'flat', paid: 1000, consumed: 1000, categories: { food: 1000 } },
        { day: '2026-12-01', group_id: 'flat', paid: 9999, consumed: 9999, categories: { rent: 9999 } },
      ],
    })

    const story = buildMonthStory(payload, '2026-11', new Date(2026, 11, 2))
    expect(story).not.toBeNull()
    expect(story.month).toBe('2026-11')
    expect(story.ongoing).toBe(false)
    expect(story.currency).toBe('EUR')
    expect(story.share).toBeCloseTo(301.86, 2)
    expect(story.fronted).toBeCloseTo(601.86, 2)
    expect(story.days).toBe(2)
  })

  it('marks the current month ongoing with no comparison change', () => {
    const payload = makePayload({
      days: [
        { day: '2026-10-10', group_id: 'flat', paid: 10000, consumed: 10000, categories: { food: 10000 } },
        { day: '2026-11-05', group_id: 'flat', paid: 8000, consumed: 8000, categories: { food: 8000 } },
      ],
    })
    const story = buildMonthStory(payload, '2026-11', new Date(2026, 10, 15, 12))
    expect(story.ongoing).toBe(true)
    expect(story.change).toBeNull()
  })

  it('computes change against the previous completed month when present', () => {
    const payload = makePayload({
      days: [
        { day: '2026-10-10', group_id: 'flat', paid: 10000, consumed: 10000, categories: { food: 10000 } },
        { day: '2026-11-10', group_id: 'flat', paid: 12500, consumed: 12500, categories: { food: 12500 } },
      ],
    })
    const story = buildMonthStory(payload, '2026-11', new Date(2026, 11, 3, 12))
    expect(story.ongoing).toBe(false)
    expect(story.change).not.toBeNull()
    expect(story.change.percent).toBe(25)
    expect(story.change.than).toBeTruthy()
  })

  it('keeps up to 6 months oldest first and up to 5 categories largest first', () => {
    const days = [
      '2026-05-10',
      '2026-06-10',
      '2026-07-10',
      '2026-08-10',
      '2026-09-10',
      '2026-10-10',
    ].map((day, idx) => ({
      day,
      group_id: 'flat',
      paid: (idx + 1) * 1000,
      consumed: (idx + 1) * 1000,
      categories: { food: (idx + 1) * 1000 },
    }))
    days.push({
      day: '2026-11-10',
      group_id: 'flat',
      paid: 21000,
      consumed: 21000,
      categories: {
        rent: 6000,
        food: 5000,
        travel: 4000,
        fun: 3000,
        health: 2000,
        other: 1000,
      },
    })

    const story = buildMonthStory(makePayload({ days }), '2026-11', new Date(2026, 11, 2))
    expect(story.months).toHaveLength(6)
    expect(story.months.map((m) => m.key)).toEqual([
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
    ])
    expect(story.categories).toHaveLength(5)
    expect(story.categories.map((c) => c.key)).toEqual(['rent', 'food', 'travel', 'fun', 'health'])
    expect(story.categories[0]).toMatchObject({ key: 'rent', name: 'Rent', color: 'blue', amount: 60 })
    expect(story.hasCategories).toBe(true)
  })

  it('sets hasCategories false when spending is uncategorized', () => {
    const payload = makePayload({
      days: [{ day: '2026-11-05', group_id: 'flat', paid: 5000, consumed: 5000, categories: { uncategorized: 5000 } }],
    })
    const story = buildMonthStory(payload, '2026-11', new Date(2026, 11, 2))
    expect(story.hasCategories).toBe(false)
  })

  it('never mixes currencies; tells the story in the currency used on most days and lists others', () => {
    const payload = makePayload({
      groups: [
        { id: 'eu', name: 'EU', is_personal: false, currency_code: 'EUR', member_id: 'm1', balance: 0 },
        { id: 'jp', name: 'JP', is_personal: false, currency_code: 'JPY', member_id: 'm2', balance: 0 },
      ],
      days: [
        { day: '2026-11-01', group_id: 'eu', paid: 5000, consumed: 5000, categories: { food: 5000 } },
        { day: '2026-11-02', group_id: 'eu', paid: 5000, consumed: 5000, categories: { food: 5000 } },
        { day: '2026-11-03', group_id: 'eu', paid: 5000, consumed: 5000, categories: { food: 5000 } },
        // Higher nominal amount, but only 1 day -> goes to `others`
        { day: '2026-11-04', group_id: 'jp', paid: 500000, consumed: 400000, categories: { food: 400000 } },
      ],
    })

    const story = buildMonthStory(payload, '2026-11', new Date(2026, 11, 2))
    expect(story.currency).toBe('EUR')
    expect(story.share).toBeCloseTo(150, 2)
    expect(story.fronted).toBeCloseTo(150, 2)
    expect(story.others).toEqual([{ code: 'JPY', share: 4000 }])
  })
})
