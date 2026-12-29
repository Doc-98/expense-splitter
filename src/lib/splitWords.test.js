import { describe, expect, it } from 'vitest'
import { formatMoney } from './currency'
import { countItems, facesPerRow, sharersLine, sharersNote, splitLine, totalReminder } from './splitWords'

const format = (n) => formatMoney(n)
const nameOf = (id) => ({ me: 'You', m: 'Marta', l: 'Luca', s: 'Sofia' })[id]
const all = ['me', 'm', 'l', 's']

describe('split wording', () => {
  it('says by how many a total is shared', () => {
    expect(splitLine([], nameOf, 'me')).toBe('Nobody shares it yet')
    expect(splitLine(['me'], nameOf, 'me')).toBe('All yours')
    expect(splitLine(['l'], nameOf, 'me')).toBe('All for Luca')
    expect([2, 3, 4].map((n) => splitLine(all.slice(0, n), nameOf, 'me'))).toEqual(['Split in two', 'Split three ways', 'Split 4 ways'])
  })

  it('says who shares an item only when it is not everyone', () => {
    expect(sharersNote([], all, nameOf)).toBe('nobody yet')
    expect(sharersNote(all, all, nameOf)).toBe('')
    expect(sharersNote(['me', 'l'], all, nameOf)).toBe('You, Luca')
    expect(sharersNote(['me', 'l', 's'], all, nameOf)).toBe('all but Marta')
    expect(sharersNote(['me', 'l', 's'], [...all, 'x'], nameOf)).toBe('3 people')
    // Somebody who left since still shares it, on top of everyone else.
    expect(sharersNote([...all, 'gone'], all, nameOf)).toBe('')
  })

  it('says it in full over the faces in the sheet', () => {
    expect(sharersLine([], all, nameOf, 'me')).toBe('Nobody yet')
    expect(sharersLine(all, all, nameOf, 'me')).toBe('Shared by everyone')
    expect(sharersLine(['me'], all, nameOf, 'me')).toBe('Only you')
    expect(sharersLine(['m'], all, nameOf, 'me')).toBe('Only Marta')
    expect(sharersLine(['me', 'l', 's'], all, nameOf, 'me')).toBe('Shared by all but Marta')
    expect(sharersLine(['me', 'l'], all, nameOf, 'me')).toBe('Shared by 2 people')
  })

  it('counts items', () => {
    expect([0, 1, 3].map(countItems)).toEqual(['0 items', '1 item', '3 items'])
  })

  it('puts up to six faces in a row, then even rows', () => {
    expect([0, 1, 6, 7, 8, 12, 13].map(facesPerRow)).toEqual([1, 1, 6, 4, 4, 6, 5])
  })
})

describe('the total typed before listing items', () => {
  it.each([
    [0, 5, true, null],
    [20, 0, false, 'The items should add up to the €20.00 you typed.'],
    [48, 0, true, '€48.00 of the €48.00 you typed is still to add.'],
    [20, 12.4, true, '€7.60 of the €20.00 you typed is still to add.'],
    [20, 20, true, 'Adds up to the €20.00 you typed.'],
    [20, 21.5, true, '€1.50 more than the €20.00 you typed.'],
    [0.3, 0.1 + 0.2, true, 'Adds up to the €0.30 you typed.'],
    [-20, -5, true, '€15.00 of the -€20.00 you typed is still to add.'],
  ])('%s against %s listed', (typed, listed, hasItems, says) => {
    expect(totalReminder(typed, listed, hasItems, format)).toBe(says)
  })
})
