// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseSplitwiseCsv } from './splitwiseImport'
import { sortIntoCategories } from './splitwiseCategories'

const HEADER = 'Date,Description,Category,Cost,Currency,Alice,Bob,Carol'
const parse = (...rows) => parseSplitwiseCsv([HEADER, ...rows].join('\n'), 'EUR').entries

const CATEGORIES = [
  { id: 'cat-eat', name: 'Eating out', color: '#e11d48' },
  { id: 'cat-trans', name: 'Transport', color: '#2563eb' },
  { id: 'cat-home', name: 'Household', color: '#059669' },
  { id: 'cat-groc', name: 'Groceries', color: '#d97706' },
]

describe('sortIntoCategories', () => {
  it('matches exact names and likely aliases without inventing categories', () => {
    const entries = parse(
      '2026-03-01,Bakery,groceries,12,EUR,6,-6,0',
      '2026-03-02,Trattoria,Dining out,40,EUR,20,-20,0',
      '2026-03-03,Metro ticket,Bus/train,6,EUR,3,-3,0',
      '2026-03-04,Sponges,Home - Other,9,EUR,4.5,-4.5,0',
      '2026-03-05,Mystery box,Food and drink - Other,15,EUR,7.5,-7.5,0'
    )

    const out = sortIntoCategories(entries, CATEGORIES, {})
    expect(out.sorted).toBe(4)
    expect(out.without).toBe(1)
    expect(out.categoryOf(entries[0])).toBe('cat-groc')
    expect(out.categoryOf(entries[1])).toBe('cat-eat')
    expect(out.categoryOf(entries[2])).toBe('cat-trans')
    expect(out.categoryOf(entries[3])).toBe('cat-home')
    expect(out.categoryOf(entries[4])).toBeNull()
  })

  it('orders rows with unmatched categories first, then by most bills descending', () => {
    const entries = parse(
      '2026-03-01,Train 1,Bus/train,10,EUR,5,-5,0',
      '2026-03-02,Train 2,Bus/train,10,EUR,5,-5,0',
      '2026-03-03,Train 3,Bus/train,10,EUR,5,-5,0',
      '2026-03-04,Pasta,Groceries,20,EUR,10,-10,0',
      '2026-03-05,Gadget,Food and drink - Other,12,EUR,6,-6,0',
      '2026-03-06,Knickknack,Unknown - Extra,8,EUR,4,-4,0',
      '2026-03-07,Knickknack 2,Unknown - Extra,8,EUR,4,-4,0'
    )

    const out = sortIntoCategories(entries, CATEGORIES, {})
    expect(out.rows.map((r) => [r.key, r.bills.length, r.category?.id ?? null])).toEqual([
      ['unknown - extra', 2, null],
      ['food and drink - other', 1, null],
      ['bus/train', 3, 'cat-trans'],
      ['groceries', 1, 'cat-groc'],
    ])
  })

  it('treats General and empty categories as having none unless the group has General', () => {
    const entries = parse(
      '2026-03-01,Soap,General,8,EUR,4,-4,0',
      '2026-03-02,Paper,,5,EUR,2.5,-2.5,0',
      '2026-03-03,Alice paid Bob,Payment,10,EUR,10,-10,0'
    )

    const withoutGeneral = sortIntoCategories(entries, CATEGORIES, {})
    expect(withoutGeneral.rows).toEqual([])
    expect(withoutGeneral.sorted).toBe(0)
    expect(withoutGeneral.without).toBe(2)
    expect(withoutGeneral.categoryOf(entries[0])).toBeNull()
    expect(withoutGeneral.categoryOf(entries[1])).toBeNull()

    const withGeneral = sortIntoCategories(entries, [...CATEGORIES, { id: 'cat-gen', name: 'General', color: '#6b7280' }], {})
    expect(withGeneral.rows).toHaveLength(1)
    expect(withGeneral.rows[0]).toMatchObject({ key: 'general', name: 'General', category: { id: 'cat-gen' } })
    expect(withGeneral.sorted).toBe(1)
    expect(withGeneral.without).toBe(1)
    expect(withGeneral.categoryOf(entries[0])).toBe('cat-gen')
  })

  it('merges categories that differ only by letter case and whitespace', () => {
    const entries = parse(
      '2026-03-01,Lunch,Dining out,18,EUR,9,-9,0',
      '2026-03-02,Brunch, dining out ,22,EUR,11,-11,0'
    )

    const out = sortIntoCategories(entries, CATEGORIES, {})
    expect(out.rows).toHaveLength(1)
    expect(out.rows[0].key).toBe('dining out')
    expect(out.rows[0].bills).toHaveLength(2)
    expect(out.sorted).toBe(2)
    expect(out.without).toBe(0)
  })

  it('applies user picks to assign an unmatched category or clear an automatic match', () => {
    const entries = parse(
      '2026-03-01,Bistro,Dining out,30,EUR,15,-15,0',
      '2026-03-02,Snack,Food and drink - Other,10,EUR,5,-5,0'
    )

    const out = sortIntoCategories(entries, CATEGORIES, {
      'dining out': null,
      'food and drink - other': 'cat-groc',
    })
    expect(out.categoryOf(entries[0])).toBeNull()
    expect(out.categoryOf(entries[1])).toBe('cat-groc')
    expect(out.sorted).toBe(1)
    expect(out.without).toBe(1)
  })

  it('ignores picks referencing a category that does not exist in the group', () => {
    const entries = parse('2026-03-01,Snack,Food and drink - Other,10,EUR,5,-5,0')
    const out = sortIntoCategories(entries, CATEGORIES, { 'food and drink - other': 'cat-missing' })
    expect(out.categoryOf(entries[0])).toBeNull()
    expect(out.sorted).toBe(0)
    expect(out.without).toBe(1)
  })

  it('never counts payments as category rows or unsorted bills', () => {
    const entries = parse(
      '2026-03-01,Alice paid Bob,Payment,20,EUR,20,-20,0',
      '2026-03-02,Settle all balances,General,15,EUR,15,-15,0'
    )
    const out = sortIntoCategories(entries, CATEGORIES, {})
    expect(out.rows).toEqual([])
    expect(out.sorted).toBe(0)
    expect(out.without).toBe(0)
  })
})
