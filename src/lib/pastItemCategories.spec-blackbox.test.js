// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { categoryExamples, pastCategories, withPastCategories } from './pastItemCategories'

const CATEGORIES = [
  { id: 'c-food', name: 'Groceries' },
  { id: 'c-home', name: 'Home' },
  { id: 'c-drink', name: 'Drinks' },
  { id: 'c-pet', name: 'Pets' },
]

const row = (name, category_id, bill = {}) => ({
  name,
  category_id,
  bills: { category_id: null, title: 'Shop', note: '', ...bill },
})

describe('pastCategories (brief 9–11)', () => {
  it('groups by name ignoring capitals, accents and punctuation', () => {
    const result = pastCategories(
      [
        row('Caffè!', 'c-drink'),
        row('CAFFE', 'c-drink'),
        row('caffe', 'c-food'),
      ],
      CATEGORIES
    )
    expect(result).toHaveLength(1)
    expect(result[0].category).toBe('Drinks')
  })

  it('uses only the last three occurrences (rows are latest first)', () => {
    const result = pastCategories(
      [
        row('Soap', 'c-home'),
        row('Soap', 'c-home'),
        row('Soap', 'c-food'),
        row('Soap', 'c-food'),
        row('Soap', 'c-food'),
      ],
      CATEGORIES
    )
    expect(result).toEqual([expect.objectContaining({ category: 'Home' })])
  })

  it('breaks a draw among the last three by picking the latest category', () => {
    const result = pastCategories(
      [row('Water', 'c-drink'), row('Water', 'c-food')],
      CATEGORIES
    )
    expect(result).toEqual([expect.objectContaining({ category: 'Drinks' })])
  })

  it('marks sure: true only when the item had that category at least twice while its bill had a different one', () => {
    const overrides = pastCategories(
      [
        row('Dog food', 'c-pet', { category_id: 'c-food' }),
        row('Dog food', 'c-pet', { category_id: 'c-food' }),
      ],
      CATEGORIES
    )
    expect(overrides).toEqual([expect.objectContaining({ category: 'Pets', sure: true })])

    const sameAsBill = pastCategories(
      [
        row('Milk', 'c-food', { category_id: 'c-food' }),
        row('Milk', 'c-food', { category_id: 'c-food' }),
      ],
      CATEGORIES
    )
    expect(sameAsBill).toEqual([expect.objectContaining({ category: 'Groceries', sure: false })])

    const billUnset = pastCategories(
      [
        row('Bread', 'c-food', { category_id: null }),
        row('Bread', 'c-food', { category_id: null }),
      ],
      CATEGORIES
    )
    expect(billUnset).toEqual([expect.objectContaining({ category: 'Groceries', sure: false })])

    const onceOverride = pastCategories(
      [row('Sponge', 'c-home', { category_id: 'c-food' })],
      CATEGORIES
    )
    expect(onceOverride).toEqual([expect.objectContaining({ category: 'Home', sure: false })])
  })

  it('never learns from imported bills (note starting "Imported from ")', () => {
    const result = pastCategories(
      [
        row('Pizza', 'c-food', { note: 'Imported from Splitwise' }),
        row('Pizza', 'c-food', { note: 'Imported from bank CSV' }),
      ],
      CATEGORIES
    )
    expect(result).toEqual([])
  })

  it('never learns from an item named like its bill', () => {
    const result = pastCategories(
      [
        row('Lidl', 'c-food', { title: 'Lidl' }),
        row('lidl', 'c-food', { title: 'LIDL!' }),
      ],
      CATEGORIES
    )
    expect(result).toEqual([])
  })

  it('ignores rows whose category no longer exists', () => {
    expect(pastCategories([row('Milk', 'deleted-cat')], CATEGORIES)).toEqual([])
  })
})

describe('withPastCategories (brief 10)', () => {
  const past = [
    { name: 'Dog food', category: 'Pets', sure: true },
    { name: 'Milk', category: 'Groceries', sure: false },
  ]

  it('replaces AI category when sure: true', () => {
    const [item] = withPastCategories([{ name: 'dog food!', category: 'Groceries' }], past)
    expect(item.category).toBe('Pets')
  })

  it('fills pastCategory only when not sure and item has no category', () => {
    const [blank, alreadySet] = withPastCategories(
      [
        { name: 'Milk', category: null },
        { name: 'Milk', category: 'Drinks' },
      ],
      past
    )
    expect(blank.pastCategory).toBe('Groceries')
    expect(blank.category).toBeNull()
    expect(alreadySet.category).toBe('Drinks')
    expect(alreadySet.pastCategory).toBeUndefined()
  })

  it('leaves unrelated items unchanged', () => {
    const [item] = withPastCategories([{ name: 'Eggs', category: 'Groceries' }], past)
    expect(item).toEqual({ name: 'Eggs', category: 'Groceries' })
  })
})

describe('categoryExamples (brief 12)', () => {
  it('caps at 40 examples, taken from every category in turn, as name and category only', () => {
    const past = []
    for (let i = 0; i < 30; i++) past.push({ name: `Food ${i}`, category: 'Groceries', sure: false })
    for (let i = 0; i < 30; i++) past.push({ name: `Home ${i}`, category: 'Home', sure: true })
    const examples = categoryExamples(past)
    expect(examples).toHaveLength(40)
    expect(examples.every((e) => Object.keys(e).sort().join(',') === 'category,name')).toBe(true)
    const countGroceries = examples.filter((e) => e.category === 'Groceries').length
    const countHome = examples.filter((e) => e.category === 'Home').length
    expect(countGroceries).toBe(20)
    expect(countHome).toBe(20)
    // Round-robin: first two entries come from different categories
    expect(examples[0].category).not.toBe(examples[1].category)
  })

  it('excludes names over 60 characters', () => {
    const okName = 'a'.repeat(60)
    const tooLong = 'b'.repeat(61)
    const examples = categoryExamples([
      { name: okName, category: 'Groceries', sure: false },
      { name: tooLong, category: 'Groceries', sure: true },
    ])
    expect(examples).toEqual([{ name: okName, category: 'Groceries' }])
  })
})
