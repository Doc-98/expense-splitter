import { describe, expect, it } from 'vitest'
import { categoryExamples, pastCategories, withPastCategories } from './pastItemCategories'

const CATEGORIES = [
  { id: 'food', name: 'Groceries' },
  { id: 'home', name: 'Household' },
]
const row = (name, category_id, billCategory = null) => ({ name, category_id, bills: { category_id: billCategory } })

describe('pastCategories', () => {
  it('follows the most common of the last three, so two corrections are enough', () => {
    const wrong = [row('Shampoo', 'food'), row('Shampoo', 'food'), row('Shampoo', 'food')]
    const category = (rows) => pastCategories(rows, CATEGORIES)[0].category
    expect(category([row('SHAMPOO', 'home'), ...wrong])).toBe('Groceries')
    expect(category([row('shampoo.', 'home'), row('Shampoo', 'home'), ...wrong])).toBe('Household')
  })

  it('takes the latest when there is no most common one', () => {
    expect(pastCategories([row('Candle', 'home'), row('Candle', 'food')], CATEGORIES)).toEqual([
      { name: 'Candle', category: 'Household', sure: false },
    ])
  })

  it('is sure only after two times that were not just the category of the bill', () => {
    const sure = (rows) => pastCategories(rows, CATEGORIES)[0].sure
    expect(sure([row('Soap', 'food', 'food'), row('Soap', 'food', 'food')])).toBe(false)
    expect(sure([row('Soap', 'food', 'home')])).toBe(false)
    expect(sure([row('Soap', 'food', 'home'), row('Soap', 'food')])).toBe(true)
  })

  it("leaves out what's named after its bill, or imported: it can be a person", () => {
    const rows = [
      { name: 'Bonifico a Mario Rossi', category_id: 'home', bills: { title: 'Bonifico a Mario Rossi', note: '' } },
      { name: 'Mario Rossi', category_id: 'home', bills: { title: 'Rent', note: 'Imported from bank statement' } },
      { name: 'Milk', category_id: 'food', bills: { title: 'Lidl', note: null } },
    ]
    expect(pastCategories(rows, CATEGORIES).map((p) => p.name)).toEqual(['Milk'])
  })

  it('leaves out deleted categories and names with nothing in them', () => {
    expect(pastCategories([row('Milk', 'gone'), row(' - ', 'food')], CATEGORIES)).toEqual([])
  })
})

describe('withPastCategories', () => {
  const past = [
    { name: 'Caffè', category: 'Groceries', sure: true },
    { name: 'Soap', category: 'Groceries', sure: false },
  ]

  it('overrules a guess only when sure, and else just offers it for a blank', () => {
    const items = [{ name: 'CAFFE', category: 'Household' }, { name: 'Soap', category: 'Household' }, { name: 'Soap' }, { name: 'Caffè latte' }]
    expect(withPastCategories(items, past)).toEqual([
      { name: 'CAFFE', category: 'Groceries' },
      { name: 'Soap', category: 'Household' },
      { name: 'Soap', pastCategory: 'Groceries' },
      { name: 'Caffè latte' },
    ])
  })

  it('changes nothing without a past', () => {
    const items = [{ name: 'Milk' }]
    expect(withPastCategories(items)).toEqual(items)
  })
})

describe('categoryExamples', () => {
  it('keeps small categories in, and stops at forty', () => {
    const past = Array.from({ length: 100 }, (_, i) => ({ name: `Food ${i}`, category: 'Groceries', sure: true }))
    past.push({ name: 'Soap', category: 'Household', sure: false })
    const examples = categoryExamples(past)
    expect(examples).toHaveLength(40)
    expect(examples).toContainEqual({ name: 'Soap', category: 'Household' })
  })

  it('takes from every category in turn, but no name over sixty characters', () => {
    const some = (category, sure) => Array.from({ length: 30 }, (_, i) => ({ name: `${category} ${i}`, category, sure }))
    const examples = categoryExamples([...some('Groceries', false), ...some('Household', true)])
    expect(examples.filter((e) => e.category === 'Groceries')).toHaveLength(20)
    expect(examples[0].category).not.toBe(examples[1].category)
    const named = (length) => ({ name: 'a'.repeat(length), category: 'Groceries', sure: true })
    expect(categoryExamples([named(60), named(61)])).toEqual([{ name: named(60).name, category: 'Groceries' }])
  })
})
