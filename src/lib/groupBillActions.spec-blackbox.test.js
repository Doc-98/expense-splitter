// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildPersonalSpaceRecap } from './groupBillActions'

const GROUP = { id: 'pg-1', name: 'Personal', is_personal: true }
const CATEGORIES = [
  { id: 'cat-food', name: 'Groceries' },
  { id: 'cat-dining', name: 'Dining out' },
  { id: 'cat-transit', name: 'Transit' },
]

describe('buildPersonalSpaceRecap (black-box)', () => {
  it('uses bill.category_id when item.category_id is null or omitted', () => {
    const bills = [
      {
        id: 'b1',
        title: 'Supermarket',
        category_id: 'cat-food',
        items: [
          { id: 'i1', total_price: 12.5, category_id: null },
          { id: 'i2', total_price: 7.5 },
        ],
      },
    ]

    const recap = buildPersonalSpaceRecap(GROUP, bills, CATEGORIES)

    expect(recap.groupName).toBe('Personal')
    expect(recap.billCount).toBe(1)
    expect(recap.totalSpent).toBe(20)
    expect(recap.categoryRows).toEqual([expect.objectContaining({ name: 'Groceries', amount: 20 })])
  })

  it('prefers item.category_id over bill.category_id when both are set', () => {
    const bills = [
      {
        id: 'b1',
        title: 'Mixed stop',
        category_id: 'cat-food',
        items: [
          { id: 'i1', total_price: 15, category_id: null },
          { id: 'i2', total_price: 10, category_id: 'cat-dining' },
        ],
      },
    ]

    const recap = buildPersonalSpaceRecap(GROUP, bills, CATEGORIES)

    expect(recap.totalSpent).toBe(25)
    expect(recap.categoryRows).toEqual([
      expect.objectContaining({ name: 'Groceries', amount: 15 }),
      expect.objectContaining({ name: 'Dining out', amount: 10 }),
    ])
  })

  it('falls back to "Uncategorized" when neither item nor bill has a category', () => {
    const bills = [
      {
        id: 'b1',
        title: 'Misc',
        category_id: null,
        items: [{ id: 'i1', total_price: 9.99, category_id: null }],
      },
    ]

    const recap = buildPersonalSpaceRecap(GROUP, bills, CATEGORIES)

    expect(recap.totalSpent).toBe(9.99)
    expect(recap.categoryRows).toEqual([expect.objectContaining({ name: 'Uncategorized', amount: 9.99 })])
  })

  it('falls back to "Uncategorized" for unknown or deleted category ids', () => {
    const bills = [
      {
        id: 'b1',
        title: 'Old bill',
        category_id: 'cat-deleted',
        items: [{ id: 'i1', total_price: 14, category_id: null }],
      },
      {
        id: 'b2',
        title: 'Item with deleted cat on valid bill cat',
        category_id: 'cat-food',
        items: [{ id: 'i2', total_price: 6, category_id: 'cat-deleted-item' }],
      },
    ]

    const recap = buildPersonalSpaceRecap(GROUP, bills, CATEGORIES)

    expect(recap.totalSpent).toBe(20)
    expect(recap.categoryRows).toEqual([expect.objectContaining({ name: 'Uncategorized', amount: 20 })])
  })

  it('aggregates multiple bills with bill-level and item-level categories and string prices accurately', () => {
    const bills = [
      {
        id: 'b1',
        title: 'Market 1',
        category_id: 'cat-food',
        items: [{ id: 'i1', total_price: '10.10', category_id: null }],
      },
      {
        id: 'b2',
        title: 'Market 2',
        category_id: null,
        items: [{ id: 'i2', total_price: '20.20', category_id: 'cat-food' }],
      },
      {
        id: 'b3',
        title: 'Metro',
        category_id: 'cat-transit',
        items: [{ id: 'i3', total_price: '4.50', category_id: null }],
      },
    ]

    const recap = buildPersonalSpaceRecap(GROUP, bills, CATEGORIES)

    expect(recap.billCount).toBe(3)
    expect(recap.totalSpent).toBeCloseTo(34.8, 2)
    const byName = new Map(recap.categoryRows.map((r) => [r.name, r.amount]))
    expect(byName.get('Groceries')).toBeCloseTo(30.3, 2)
    expect(byName.get('Transit')).toBeCloseTo(4.5, 2)
    expect(byName.has('Uncategorized')).toBe(false)
  })

  it('handles empty or null bills list cleanly', () => {
    expect(buildPersonalSpaceRecap(GROUP, [], CATEGORIES)).toEqual({
      groupName: 'Personal',
      totalSpent: 0,
      billCount: 0,
      categoryRows: [],
    })

    const nullRecap = buildPersonalSpaceRecap(GROUP, null, CATEGORIES)
    expect(nullRecap.billCount).toBe(0)
    expect(nullRecap.totalSpent).toBe(0)
    expect(nullRecap.categoryRows).toEqual([])
  })

  it('handles bills with no items and empty categories array without crashing', () => {
    const bills = [
      { id: 'b1', title: 'Empty bill', category_id: 'cat-food', items: [] },
      { id: 'b2', title: 'Tagged bill', category_id: 'cat-food', items: [{ id: 'i1', total_price: 5, category_id: null }] },
    ]

    const recap = buildPersonalSpaceRecap(GROUP, bills, [])
    expect(recap.billCount).toBe(2)
    expect(recap.totalSpent).toBe(5)
    expect(recap.categoryRows).toEqual([expect.objectContaining({ name: 'Uncategorized', amount: 5 })])
  })
})
