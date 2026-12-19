// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  computeCategoryTotals,
  computeMyCategorySpend,
  mergeCategorySpend,
  computeDailyTotalsForGroup,
} from './categoryStats'

describe('computeCategoryTotals', () => {
  it('uses the item category, then the bill category, then uncategorized', () => {
    const bills = [
      { id: 'b1', category_id: 'food' },
      { id: 'b2', category_id: null },
    ]
    const items = [
      { bill_id: 'b1', category_id: null, total_price: 10 },
      { bill_id: 'b1', category_id: 'fun', total_price: 5 },
      { bill_id: 'b2', category_id: null, total_price: 2 },
      { bill_id: 'ghost', category_id: null, total_price: 1 },
    ]
    expect(computeCategoryTotals({ bills, items })).toEqual({ food: 10, fun: 5, uncategorized: 3 })
  })

  it('rounds to cents once at the end, coercing string prices', () => {
    const items = [
      { bill_id: 'b', category_id: 'c', total_price: '0.1' },
      { bill_id: 'b', category_id: 'c', total_price: '0.2' },
    ]
    expect(computeCategoryTotals({ bills: [], items })).toEqual({ c: 0.3 })
  })

  it('returns an empty object for no items', () => {
    expect(computeCategoryTotals({ bills: [], items: [] })).toEqual({})
  })
})

describe('computeMyCategorySpend', () => {
  const categoryNameById = new Map([
    ['c1', '  Groceries '],
    ['c2', 'groceries'],
    ['c3', 'Fun'],
  ])
  const me = new Set(['me'])

  it('allocates only my proportional share of an item', () => {
    const out = computeMyCategorySpend({
      bills: [{ id: 'b', category_id: 'c3' }],
      items: [{ id: 'i', bill_id: 'b', category_id: null, total_price: 30 }],
      itemShares: [
        { item_id: 'i', user_id: 'me', shares: 1 },
        { item_id: 'i', user_id: 'you', shares: 2 },
      ],
      myParticipantIds: me,
      categoryNameById,
    })
    expect(out).toEqual({ fun: { name: 'Fun', amount: 10 } })
  })

  it('merges the same name case-insensitively across category ids, keeping the first trimmed name', () => {
    const out = computeMyCategorySpend({
      bills: [{ id: 'b', category_id: null }],
      items: [
        { id: 'i1', bill_id: 'b', category_id: 'c1', total_price: 10 },
        { id: 'i2', bill_id: 'b', category_id: 'c2', total_price: 5 },
      ],
      itemShares: [
        { item_id: 'i1', user_id: 'me', shares: 1 },
        { item_id: 'i2', user_id: 'me', shares: 1 },
      ],
      myParticipantIds: me,
      categoryNameById,
    })
    expect(out).toEqual({ groceries: { name: 'Groceries', amount: 15 } })
  })

  it('falls back to the bill category, then Uncategorized when the name is unknown', () => {
    const out = computeMyCategorySpend({
      bills: [{ id: 'b1', category_id: 'c3' }, { id: 'b2', category_id: 'missing' }],
      items: [
        { id: 'i1', bill_id: 'b1', category_id: null, total_price: 4 },
        { id: 'i2', bill_id: 'b2', category_id: null, total_price: 6 },
        { id: 'i3', bill_id: 'nope', category_id: null, total_price: 1 },
      ],
      itemShares: [
        { item_id: 'i1', user_id: 'me', shares: 1 },
        { item_id: 'i2', user_id: 'me', shares: 1 },
        { item_id: 'i3', user_id: 'me', shares: 1 },
      ],
      myParticipantIds: me,
      categoryNameById,
    })
    expect(out).toEqual({ fun: { name: 'Fun', amount: 4 }, uncategorized: { name: 'Uncategorized', amount: 7 } })
  })

  it('skips items with no shares, zero total shares, or none of mine', () => {
    const out = computeMyCategorySpend({
      bills: [],
      items: [
        { id: 'a', bill_id: 'b', category_id: 'c3', total_price: 10 },
        { id: 'b', bill_id: 'b', category_id: 'c3', total_price: 10 },
        { id: 'c', bill_id: 'b', category_id: 'c3', total_price: 10 },
      ],
      itemShares: [
        { item_id: 'b', user_id: 'me', shares: 0 },
        { item_id: 'c', user_id: 'you', shares: 1 },
      ],
      myParticipantIds: me,
      categoryNameById,
    })
    expect(out).toEqual({})
  })

  it('rounds each category to cents', () => {
    const out = computeMyCategorySpend({
      bills: [],
      items: [{ id: 'i', bill_id: 'b', category_id: 'c3', total_price: 10 }],
      itemShares: [
        { item_id: 'i', user_id: 'me', shares: 1 },
        { item_id: 'i', user_id: 'a', shares: 1 },
        { item_id: 'i', user_id: 'b', shares: 1 },
      ],
      myParticipantIds: me,
      categoryNameById,
    })
    expect(out.fun.amount).toBe(3.33)
  })

  it('counts every membership id that is "me" across groups', () => {
    const out = computeMyCategorySpend({
      bills: [],
      items: [{ id: 'i', bill_id: 'b', category_id: 'c3', total_price: 20 }],
      itemShares: [
        { item_id: 'i', user_id: 'me1', shares: 1 },
        { item_id: 'i', user_id: 'me2', shares: 1 },
        { item_id: 'i', user_id: 'x', shares: 2 },
      ],
      myParticipantIds: new Set(['me1', 'me2']),
      categoryNameById,
    })
    expect(out.fun.amount).toBe(10)
  })
})

describe('mergeCategorySpend', () => {
  it('sums shared keys keeping the first name, and carries over unique ones', () => {
    const first = { food: { name: 'Food', amount: 10.1 } }
    const second = { food: { name: 'FOOD', amount: 0.2 }, fun: { name: 'Fun', amount: 3 } }
    expect(mergeCategorySpend(first, second)).toEqual({
      food: { name: 'Food', amount: 10.3 },
      fun: { name: 'Fun', amount: 3 },
    })
  })

  it('does not mutate its inputs', () => {
    const first = { a: { name: 'A', amount: 1 } }
    const second = { a: { name: 'A', amount: 2 } }
    mergeCategorySpend(first, second)
    expect(first.a.amount).toBe(1)
    expect(second.a.amount).toBe(2)
  })
})

describe('computeDailyTotalsForGroup', () => {
  // Local-time constructors so the day key is the same in any timezone.
  const day = (d, h = 12) => new Date(2026, 2, d, h).toISOString()

  it('buckets by the bill local calendar day with the full item price', () => {
    const bills = [
      { id: 'b1', created_at: day(5, 0), category_id: 'food' },
      { id: 'b2', created_at: day(5, 23), category_id: null },
      { id: 'b3', created_at: day(6) },
    ]
    const items = [
      { bill_id: 'b1', category_id: null, total_price: 10 },
      { bill_id: 'b1', category_id: 'fun', total_price: 2.5 },
      { bill_id: 'b2', category_id: null, total_price: 1 },
      { bill_id: 'b3', category_id: null, total_price: 7 },
    ]
    expect(computeDailyTotalsForGroup({ bills, items })).toEqual({
      '2026-03-05': { total: 13.5, categories: { food: 10, fun: 2.5, uncategorized: 1 } },
      '2026-03-06': { total: 7, categories: { uncategorized: 7 } },
    })
  })

  it('ignores items whose bill is missing and rounds float drift', () => {
    const bills = [{ id: 'b', created_at: day(1), category_id: 'c' }]
    const items = [
      { bill_id: 'b', category_id: null, total_price: '0.1' },
      { bill_id: 'b', category_id: null, total_price: '0.2' },
      { bill_id: 'x', category_id: null, total_price: 99 },
    ]
    expect(computeDailyTotalsForGroup({ bills, items })).toEqual({
      '2026-03-01': { total: 0.3, categories: { c: 0.3 } },
    })
  })
})

describe('half-cent rounding (half away from zero, like Postgres round(x, 2))', () => {
  it('rounds a personal category share and a daily group total the same way on both signs', () => {
    const bills = [{ id: 'b1', category_id: null, created_at: '2026-05-02T12:00:00Z' }]
    const shares = [
      { item_id: 'i1', user_id: 'a', shares: 1 },
      { item_id: 'i1', user_id: 'b', shares: 1 },
    ]
    const mine = (price) =>
      computeMyCategorySpend({
        bills,
        items: [{ id: 'i1', bill_id: 'b1', total_price: price, category_id: null }],
        itemShares: shares,
        myParticipantIds: new Set(['a']),
        categoryNameById: new Map(),
      }).uncategorized.amount
    expect(mine(2.01)).toBe(1.01)
    expect(mine(-0.01)).toBe(-0.01)
    const day = computeDailyTotalsForGroup({ bills, items: [{ id: 'i1', bill_id: 'b1', total_price: 1.005, category_id: null }] })
    expect(Object.values(day)[0].total).toBe(1.01)
  })

  it('rounds 0.01 split two ways to 0.01 and sums two same-day 10.00 three-way shares to 6.67', () => {
    const bills = [
      { id: 'b1', category_id: null, created_at: '2026-02-01T10:00:00Z' },
      { id: 'b2', category_id: null, created_at: '2026-02-01T14:00:00Z' },
    ]
    const thirds = ['i1', 'i2'].flatMap((item_id) => ['a', 'b', 'c'].map((user_id) => ({ item_id, user_id, shares: 1 })))
    const spend = (items, itemShares) =>
      computeMyCategorySpend({
        bills,
        items,
        itemShares,
        myParticipantIds: new Set(['a']),
        categoryNameById: new Map(),
      }).uncategorized.amount
    const halves = [
      { item_id: 'i1', user_id: 'a', shares: 1 },
      { item_id: 'i1', user_id: 'b', shares: 1 },
    ]
    expect(spend([{ id: 'i1', bill_id: 'b1', total_price: 0.01, category_id: null }], halves)).toBe(0.01)
    expect(spend([{ id: 'i1', bill_id: 'b1', total_price: 10, category_id: null }], thirds)).toBe(3.33)
    expect(
      spend(
        [
          { id: 'i1', bill_id: 'b1', total_price: 10, category_id: null },
          { id: 'i2', bill_id: 'b2', total_price: 10, category_id: null },
        ],
        thirds,
      ),
    ).toBe(6.67)
  })
})
