// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { searchBills, getBillTagIds, matchesTags, billTotal, matchesPriceRange, filterBills } from './billFilters'

const bill = (over = {}) => ({ id: 'b1', title: 'Sourdough bread', note: 'for the party', items: [], ...over })

// Whether a bill is found as typed, not as a similar name.
function matchesSearch(candidate, query) {
  const { bills, closeMatches } = searchBills([candidate], query)
  return !closeMatches && bills.length === 1
}

describe('searching as typed', () => {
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

describe('forgiving search', () => {
  const named = (title, note = null) => ({ title, note, items: [] })
  const titles = (query, bills) => searchBills(bills, query).bills.map((b) => b.title)

  it('ignores accents, both ways, and word order', () => {
    expect(matchesSearch(named('Caffè Roma'), 'caffe')).toBe(true)
    expect(matchesSearch(named('Caffe Roma'), 'caffè')).toBe(true)
    expect(matchesSearch(named('Lidl - Tuesday'), 'tuesday lidl')).toBe(true)
    expect(matchesSearch(named('Lidl', 'with Marta'), 'marta lidl')).toBe(true)
    expect(matchesSearch(named('Lidl - Tuesday'), 'lidl friday')).toBe(false)
  })

  it('still finds symbols and emoji on their own', () => {
    expect(matchesSearch(named('🍕 night'), '🍕')).toBe(true)
    expect(matchesSearch(named('Dinner'), '🍕')).toBe(false)
  })

  it('falls back to similar names only when nothing matches as typed', () => {
    const bills = [named('Lidl'), named('Supermercato'), named('Little shop')]
    expect(titles('lild', bills)).toEqual(['Lidl'])
    expect(titles('supermecato', bills)).toEqual(['Supermercato'])
    expect(titles('supremer', bills)).toEqual(['Supermercato']) // mid-typing
    expect(titles('lidl', bills)).toEqual(['Lidl'])
    expect(titles('zzzzzz', bills)).toEqual([])
    expect(titles('lxd', bills)).toEqual([]) // too short to guess
    expect(searchBills(bills, 'lild').closeMatches).toBe(true)
    expect(searchBills(bills, 'lidl').closeMatches).toBe(false)
    expect(searchBills(bills, '').closeMatches).toBe(false)
  })

  it('forgives a missing or doubled letter while the word is still being typed', () => {
    const bills = [named('Restaurant'), named('Groceries'), named('Taxi')]
    expect(titles('restur', bills)).toEqual(['Restaurant'])
    expect(titles('grocce', bills)).toEqual(['Groceries'])
  })

  it('does not offer similar names because another filter hid the real match', () => {
    const bills = [
      { title: 'Lidl', items: [{ total_price: 50 }] },
      { title: 'Lido', items: [{ total_price: 5 }] },
    ]
    expect(filterBills(searchBills(bills, 'lidl').bills, { maxPrice: 10 })).toEqual([])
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
    const out = filterBills(bills, { tagIds: new Set(['fun']), minPrice: 50 })
    expect(out.map((b) => b.id)).toEqual(['3'])
  })

  it('applies price bounds on the summed total', () => {
    expect(filterBills(bills, { minPrice: 12, maxPrice: 30 }).map((b) => b.id)).toEqual(['1', '2'])
  })
})
