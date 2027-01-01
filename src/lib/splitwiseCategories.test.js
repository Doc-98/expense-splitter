import { describe, expect, it } from 'vitest'
import { sortIntoCategories } from './splitwiseCategories'

const CATEGORIES = [
  { id: 'groc', name: 'Groceries' },
  { id: 'eat', name: 'Eating out' },
  { id: 'home', name: 'Household' },
  { id: 'bills', name: 'Bills & utilities' },
]
const entries = (...names) => names.map((category, i) => ({ key: `k${i}`, category }))
const FILE = entries('Groceries', 'Dining out', 'groceries ', 'Pet food', 'General', '', 'Electricity', 'Groceries')
const shown = ({ rows }) => rows.map((r) => [r.name, r.bills, r.category?.id ?? null])

describe('Splitwise categories, as the group calls them', () => {
  it('have a row each, what needs a choice first and then the most bills', () => {
    const sorting = sortIntoCategories(FILE, CATEGORIES)
    expect(shown(sorting)).toEqual([
      ['Pet food', 1, null],
      ['Groceries', 3, 'groc'],
      ['Dining out', 1, 'eat'],
      ['Electricity', 1, 'bills'],
    ])
    expect([sorting.sorted, sorting.without]).toEqual([5, 2])
    expect(FILE.map((e) => sorting.categoryOf(e)?.id ?? null)).toEqual(['groc', 'eat', 'groc', null, null, null, 'bills', 'groc'])
  })

  it('go by what was picked, which can also be none', () => {
    const sorting = sortIntoCategories(FILE, CATEGORIES, { 'pet food': 'home', groceries: null })
    expect(shown(sorting)[0]).toEqual(['Groceries', 3, null])
    expect(sorting.sorted).toBe(3)
    expect(sorting.categoryOf(FILE[3]).id).toBe('home')
  })

  it('forget a pick whose category is gone', () => {
    expect(sortIntoCategories(FILE, CATEGORIES, { 'pet food': 'deleted' }).categoryOf(FILE[3])).toBeNull()
  })

  it('have no rows in a group without categories', () => {
    const sorting = sortIntoCategories(FILE, [])
    expect([sorting.rows, sorting.without]).toEqual([[], 8])
  })

  it('take General for a category only when the group has one', () => {
    const own = [...CATEGORIES, { id: 'gen', name: 'General' }]
    const sorting = sortIntoCategories(FILE, own)
    expect([sorting.categoryOf(FILE[4]).id, sorting.without]).toEqual(['gen', 1])
  })
})
