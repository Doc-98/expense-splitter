// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { buildTitleGroups, applyAiSuggestions } from './plan'

const categories = [
  { id: 'c-food', name: 'Eating out' },
  { id: 'c-groc', name: 'Groceries' },
]
const bill = (over) => ({ id: 'b', title: 'Lidl', note: '', total: 10, ...over })

describe('buildTitleGroups', () => {
  it('groups titles that differ only by case and whitespace, keeping the first display title', () => {
    const groups = buildTitleGroups(
      [
        bill({ id: '1', title: '  Lidl  Roma ' }),
        bill({ id: '2', title: 'LIDL roma' }),
        bill({ id: '3', title: 'Conad' }),
      ],
      categories
    )
    expect(groups).toHaveLength(2)
    expect(groups[0]).toMatchObject({ key: 'lidl roma', title: 'Lidl  Roma', billIds: ['1', '2'] })
    expect(groups[1].billIds).toEqual(['3'])
  })

  it('sums totals, coercing strings and ignoring non-numeric values', () => {
    const [g] = buildTitleGroups(
      [bill({ id: '1', total: '12.5' }), bill({ id: '2', total: 7.5 }), bill({ id: '3', total: undefined }), bill({ id: '4', total: 'x' })],
      categories
    )
    expect(g.totalAmount).toBe(20)
  })

  it('skips bills with an empty, whitespace-only or missing title', () => {
    expect(buildTitleGroups([bill({ title: '' }), bill({ title: '   ' }), bill({ title: null }), bill({ title: undefined })], categories)).toEqual([])
  })

  it('suggests from the Splitwise note, including through aliases', () => {
    const [g1, g2] = buildTitleGroups(
      [
        bill({ id: '1', title: 'A', note: 'Imported from Splitwise (Groceries)' }),
        bill({ id: '2', title: 'B', note: 'Imported from Splitwise (Dining out)' }),
      ],
      categories
    )
    expect(g1).toMatchObject({ source: 'splitwise', suggestedCategoryId: 'c-groc' })
    expect(g2).toMatchObject({ source: 'splitwise', suggestedCategoryId: 'c-food' })
  })

  it('leaves a group unsuggested when the note has no matchable category', () => {
    const [g] = buildTitleGroups(
      [bill({ note: 'Imported from Splitwise (Rent)' }), bill({ id: '2', note: null })],
      categories
    )
    expect(g).toMatchObject({ source: 'none', suggestedCategoryId: null })
  })

  it('the first bill with a matchable category decides, and later ones never override it', () => {
    const [g] = buildTitleGroups(
      [
        bill({ id: '1', note: 'no category here' }),
        bill({ id: '2', note: 'Imported from Splitwise (Groceries)' }),
        bill({ id: '3', note: 'Imported from Splitwise (Dining out)' }),
      ],
      categories
    )
    expect(g.suggestedCategoryId).toBe('c-groc')
    expect(g.billIds).toEqual(['1', '2', '3'])
  })

  it('returns [] for no bills', () => {
    expect(buildTitleGroups([], categories)).toEqual([])
  })
})

describe('applyAiSuggestions', () => {
  const groups = [
    { key: 'a', title: 'Pizzeria', billIds: ['1'], totalAmount: 5, source: 'none', suggestedCategoryId: null },
    { key: 'b', title: 'Coop', billIds: ['2'], totalAmount: 5, source: 'splitwise', suggestedCategoryId: 'c-groc' },
    { key: 'c', title: 'Mystery', billIds: ['3'], totalAmount: 5, source: 'none', suggestedCategoryId: null },
  ]

  it('fills only groups with no suggestion yet', () => {
    const out = applyAiSuggestions(
      groups,
      new Map([['Pizzeria', 'Eating out'], ['Coop', 'Eating out']]),
      categories
    )
    expect(out[0]).toMatchObject({ source: 'ai', suggestedCategoryId: 'c-food' })
    expect(out[1]).toMatchObject({ source: 'splitwise', suggestedCategoryId: 'c-groc' })
    expect(out[2].source).toBe('none')
  })

  it('ignores null suggestions and names that are not an existing category', () => {
    const out = applyAiSuggestions(
      groups,
      new Map([['Pizzeria', null], ['Mystery', 'Made up']]),
      categories
    )
    expect(out[0].source).toBe('none')
    expect(out[2].source).toBe('none')
  })

  it('matches category names exactly (case-sensitive)', () => {
    const out = applyAiSuggestions(groups, new Map([['Pizzeria', 'eating out']]), categories)
    expect(out[0].source).toBe('none')
  })

  it('does not mutate the input groups', () => {
    applyAiSuggestions(groups, new Map([['Pizzeria', 'Eating out']]), categories)
    expect(groups[0].source).toBe('none')
  })
})
