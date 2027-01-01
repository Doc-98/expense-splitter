// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { extractSplitwiseCategoryFromNote, matchCategoryByName } from './categoryMatch'

describe('extractSplitwiseCategoryFromNote', () => {
  it('pulls the category out of the import note', () => {
    expect(extractSplitwiseCategoryFromNote('Imported from Splitwise (Dining out)')).toBe('Dining out')
  })

  it('finds it inside a longer note and trims the name', () => {
    expect(extractSplitwiseCategoryFromNote('Hi\nImported from Splitwise (  Groceries ) - extra')).toBe('Groceries')
  })

  it('returns null when there is no category, no note, or an empty pair of brackets', () => {
    expect(extractSplitwiseCategoryFromNote('Imported from Splitwise')).toBeNull()
    expect(extractSplitwiseCategoryFromNote('')).toBeNull()
    expect(extractSplitwiseCategoryFromNote(null)).toBeNull()
    expect(extractSplitwiseCategoryFromNote(undefined)).toBeNull()
    expect(extractSplitwiseCategoryFromNote('Imported from Splitwise ()')).toBeNull()
    expect(extractSplitwiseCategoryFromNote('Something else (Groceries)')).toBeNull()
  })

  it('returns an empty string for a whitespace-only name', () => {
    expect(extractSplitwiseCategoryFromNote('Imported from Splitwise (   )')).toBe('')
  })
})

describe('matchCategoryByName', () => {
  const categories = [
    { id: '1', name: 'Eating out' },
    { id: '2', name: ' Groceries ' },
    { id: '3', name: 'Transport' },
    { id: '4', name: 'Bills & Utilities' },
    { id: '5', name: 'Other' },
  ]

  it('matches exactly, ignoring case and surrounding whitespace on both sides', () => {
    expect(matchCategoryByName('  EATING OUT ', categories).id).toBe('1')
    expect(matchCategoryByName('groceries', categories).id).toBe('2')
  })

  it('falls back to the Splitwise alias table', () => {
    expect(matchCategoryByName('Dining out', categories).id).toBe('1')
    expect(matchCategoryByName('Taxi', categories).id).toBe('3')
    expect(matchCategoryByName('Rent', categories).id).toBe('4')
    expect(matchCategoryByName('Entertainment', categories).id).toBe('5')
  })

  it('knows where Splitwise keeps a smaller one, and the rest of each', () => {
    const cats = [...categories, { id: '6', name: 'Household' }]
    const ids = (...names) => names.map((name) => matchCategoryByName(name, cats)?.id ?? null)
    expect(ids('Bus/train', 'TV/Phone/Internet', 'Furniture', 'Pets', 'Movies')).toEqual(['3', '4', '6', '6', '5'])
    expect(ids('Home - Other', 'Utilities - Other', 'Food and drink - Other')).toEqual(['6', '4', null])
  })

  it('takes the closest one the group has', () => {
    const cats = [...categories, { id: '7', name: 'Travels' }, { id: '8', name: 'Pets' }]
    expect(matchCategoryByName('Plane', cats).id).toBe('7')
    expect(matchCategoryByName('Pets', cats).id).toBe('8')
    expect(matchCategoryByName('Plane', categories).id).toBe('3')
  })

  it('makes nothing of General, which is what nobody chose', () => {
    expect(matchCategoryByName('General', categories)).toBeNull()
    expect(matchCategoryByName('General', [{ id: 'g', name: 'General' }]).id).toBe('g')
  })

  it('prefers an exact name over an alias', () => {
    const cats = [{ id: 'a', name: 'Restaurant' }, { id: 'b', name: 'Eating out' }]
    expect(matchCategoryByName('Restaurant', cats).id).toBe('a')
  })

  it('never invents a category: an alias whose target is missing yields null', () => {
    expect(matchCategoryByName('Dining out', [{ id: '3', name: 'Transport' }])).toBeNull()
    expect(matchCategoryByName('Unknown thing', categories)).toBeNull()
  })

  it('returns null for empty input or no categories', () => {
    expect(matchCategoryByName('', categories)).toBeNull()
    expect(matchCategoryByName('   ', categories)).toBeNull()
    expect(matchCategoryByName(null, categories)).toBeNull()
    expect(matchCategoryByName(undefined, categories)).toBeNull()
    expect(matchCategoryByName('Groceries', [])).toBeNull()
  })

  it('does not fold accents', () => {
    expect(matchCategoryByName('Caffè', [{ id: 'x', name: 'Caffe' }])).toBeNull()
  })

  it('on duplicate names the last category wins', () => {
    const cats = [{ id: 'first', name: 'Health' }, { id: 'last', name: 'health' }]
    expect(matchCategoryByName('Health', cats).id).toBe('last')
  })
})
