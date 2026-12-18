// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { matchesSearch, getBillTagIds, matchesTags, billTotal, matchesPriceRange, filterBills } from './billFilters'

const bill = (over = {}) => ({ id: 'b1', title: 'Sourdough bread', note: 'for the party', items: [], ...over })

describe('matchesSearch', () => {
  it('matches everything on an empty or whitespace-only query', () => {
    expect(matchesSearch(bill(), '')).toBe(true)
    expect(matchesSearch(bill(), '   ')).toBe(true)
  })

  it('is a case-insensitive substring match on title and note', () => {
    expect(matchesSearch(bill(), 'READ')).toBe(true)
    expect(matchesSearch(bill(), 'party')).toBe(true)
    expect(matchesSearch(bill(), '  Bread  ')).toBe(true)
    expect(matchesSearch(bill(), 'pizza')).toBe(false)
  })

  it('tolerates missing title and note', () => {
    expect(matchesSearch({ items: [] }, 'x')).toBe(false)
    expect(matchesSearch({ title: null, note: null }, '')).toBe(true)
  })
})

describe('getBillTagIds', () => {
  it('uses the item category, falling back to the bill category, then uncategorized', () => {
    const b = bill({
      category_id: 'bill-cat',
      items: [{ category_id: 'item-cat' }, { category_id: null }],
    })
    expect(getBillTagIds(b)).toEqual(new Set(['item-cat', 'bill-cat']))
    expect(getBillTagIds(bill({ items: [{ category_id: null }] }))).toEqual(new Set(['uncategorized']))
  })

  it('returns no tags for a bill without items', () => {
    expect(getBillTagIds(bill({ category_id: 'c', items: [] })).size).toBe(0)
    expect(getBillTagIds({}).size).toBe(0)
  })
})

describe('matchesTags', () => {
  const b = bill({ items: [{ category_id: 'a' }, { category_id: 'b' }] })

  it('passes when nothing is selected', () => {
    expect(matchesTags(b, new Set(), 'all')).toBe(true)
    expect(matchesTags(b, undefined, 'any')).toBe(true)
  })

  it('"any" needs at least one selected tag', () => {
    expect(matchesTags(b, new Set(['a', 'z']), 'any')).toBe(true)
    expect(matchesTags(b, new Set(['y', 'z']), 'any')).toBe(false)
  })

  it('"all" needs every selected tag, possibly from different items', () => {
    expect(matchesTags(b, new Set(['a', 'b']), 'all')).toBe(true)
    expect(matchesTags(b, new Set(['a', 'z']), 'all')).toBe(false)
  })

  it('the synthetic uncategorized tag is filterable', () => {
    const untagged = bill({ items: [{ category_id: null }] })
    expect(matchesTags(untagged, new Set(['uncategorized']), 'any')).toBe(true)
  })
})

describe('billTotal / matchesPriceRange', () => {
  it('sums item totals, coercing numeric strings', () => {
    expect(billTotal(bill({ items: [{ total_price: '10.5' }, { total_price: 4.5 }] }))).toBe(15)
    expect(billTotal(bill())).toBe(0)
    expect(billTotal({})).toBe(0)
  })

  it('bounds are inclusive on both ends and null means unbounded', () => {
    expect(matchesPriceRange(10, 10, 20)).toBe(true)
    expect(matchesPriceRange(20, 10, 20)).toBe(true)
    expect(matchesPriceRange(9.99, 10, 20)).toBe(false)
    expect(matchesPriceRange(20.01, 10, 20)).toBe(false)
    expect(matchesPriceRange(5, null, null)).toBe(true)
    expect(matchesPriceRange(5, undefined, 4)).toBe(false)
  })

  it('treats a 0 minimum as a real bound, not as unset', () => {
    expect(matchesPriceRange(-1, 0, null)).toBe(false)
  })
})

describe('filterBills', () => {
  const bills = [
    bill({ id: '1', title: 'Coop', items: [{ category_id: 'groc', total_price: 30 }] }),
    bill({ id: '2', title: 'Cinema', note: '', items: [{ category_id: 'fun', total_price: 12 }] }),
    bill({ id: '3', title: 'Coop again', note: '', items: [{ category_id: 'fun', total_price: 80 }] }),
  ]

  it('returns everything with no filters', () => {
    expect(filterBills(bills)).toHaveLength(3)
    expect(filterBills(bills, {})).toHaveLength(3)
  })

  it('requires a bill to pass every active filter', () => {
    const out = filterBills(bills, { query: 'coop', tagIds: new Set(['fun']), minPrice: 50 })
    expect(out.map((b) => b.id)).toEqual(['3'])
  })

  it('applies price bounds on the summed total', () => {
    expect(filterBills(bills, { minPrice: 12, maxPrice: 30 }).map((b) => b.id)).toEqual(['1', '2'])
  })
})
