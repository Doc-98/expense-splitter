import { describe, expect, it } from 'vitest'
import { formatMoney } from './currency'
import {
  countItems,
  facesPerRow,
  sharersLine,
  sharersNote,
  splitLine,
  totalReminder,
} from './splitWords'

const eur = (n) => formatMoney(n, 'EUR')
const NAMES = { you: 'You', marta: 'Marta', luca: 'Luca', sofia: 'Sofia', sam: 'Sam' }
const nameOf = (id) => NAMES[id] ?? id

describe('splitWords (black-box refunds and public surface)', () => {
  describe('totalReminder', () => {
    it('returns null when typed total is 0 or -0', () => {
      expect(totalReminder(0, 0, false, eur)).toBeNull()
      expect(totalReminder(-0, 0, false, eur)).toBeNull()
      expect(totalReminder(0, 10, true, eur)).toBeNull()
    })

    it('matches the exact positive wording from the brief', () => {
      expect(totalReminder(48, 0, false, eur)).toBe(
        'The items should add up to the €48.00 you typed.',
      )
      expect(totalReminder(48, 27.7, true, eur)).toBe(
        '€20.30 of the €48.00 you typed is still to add.',
      )
      expect(totalReminder(48, 48, true, eur)).toBe(
        'Adds up to the €48.00 you typed.',
      )
      expect(totalReminder(48, 50, true, eur)).toBe(
        '€2.00 more than the €48.00 you typed.',
      )
    })

    it('formats refund totals with the minus before the symbol and never €-', () => {
      const noItems = totalReminder(-10, 0, false, eur)
      expect(noItems).toBe('The items should add up to the -€10.00 you typed.')
      expect(noItems).not.toContain('€-')

      const exact = totalReminder(-10, -10, true, eur)
      expect(exact).toBe('Adds up to the -€10.00 you typed.')
      expect(exact).not.toContain('€-')

      const short = totalReminder(-10, -6, true, eur)
      expect(short).toContain('-€10.00')
      expect(short).toContain('still to add')
      expect(short).not.toContain('more than')
      expect(short).not.toContain('€-')

      const over = totalReminder(-10, -12, true, eur)
      expect(over).toContain('-€10.00')
      expect(over).toContain('more than')
      expect(over).not.toContain('still to add')
      expect(over).not.toContain('€-')
    })

    it('shows no minus sign when typed or difference rounds to zero', () => {
      const tinyTyped = totalReminder(-0.001, 0, false, eur)
      if (tinyTyped !== null) {
        expect(tinyTyped).not.toContain('-€0.00')
        expect(tinyTyped).not.toContain('€-')
      }

      const tinyDiff = totalReminder(-10, -9.999, true, eur)
      expect(tinyDiff).not.toContain('-€0.00')
      expect(tinyDiff).not.toContain('€-')
    })
  })

  describe('countItems', () => {
    it('counts 0, 1, 2, and more items', () => {
      expect(countItems(0)).toMatch(/^(0|no) items$/i)
      expect(countItems(1)).toBe('1 item')
      expect(countItems(2)).toBe('2 items')
      expect(countItems(5)).toBe('5 items')
    })
  })

  describe('splitLine', () => {
    it('describes who shares the total', () => {
      expect(splitLine([], nameOf, 'you')).toBe('Nobody shares it yet')
      expect(splitLine(['you'], nameOf, 'you')).toBe('All yours')
      expect(splitLine(['marta'], nameOf, 'you')).toBe('All for Marta')
      expect(splitLine(['you', 'marta'], nameOf, 'you')).toBe('Split in two')
      expect(splitLine(['you', 'marta', 'luca'], nameOf, 'you')).toBe('Split three ways')
      expect(splitLine(['you', 'marta', 'luca', 'sofia', 'sam'], nameOf, 'you')).toBe(
        'Split 5 ways',
      )
    })
  })

  describe('sharersNote', () => {
    const everyone = ['you', 'marta', 'luca', 'sofia', 'sam']

    it('returns empty string when everyone shares, otherwise summarizes who shares', () => {
      expect(sharersNote(everyone, everyone, nameOf)).toBe('')
      expect(sharersNote([], everyone, nameOf)).toBe('nobody yet')
      expect(sharersNote(['you'], everyone, nameOf)).toBe('You')
      expect(sharersNote(['you', 'marta'], everyone, nameOf)).toBe('You, Marta')
      expect(sharersNote(['you', 'marta', 'luca', 'sofia'], everyone, nameOf)).toBe(
        'all but Sam',
      )
      expect(sharersNote(['you', 'marta', 'luca'], everyone, nameOf)).toBe('3 people')
    })
  })

  describe('sharersLine', () => {
    const everyone = ['you', 'marta', 'luca', 'sofia']

    it('returns a summary string for empty, single, subset, and all sharers', () => {
      expect(typeof sharersLine([], everyone, nameOf, 'you')).toBe('string')
      expect(sharersLine(['you'], everyone, nameOf, 'you')).toBeTruthy()
      expect(sharersLine(['you', 'marta'], everyone, nameOf, 'you')).toBeTruthy()
      expect(sharersLine(everyone, everyone, nameOf, 'you')).toBeTruthy()
    })
  })

  describe('facesPerRow', () => {
    it('returns a positive whole number no greater than the count for non-empty rows', () => {
      for (const n of [1, 2, 3, 4, 5, 8]) {
        const perRow = facesPerRow(n)
        expect(Number.isInteger(perRow)).toBe(true)
        expect(perRow).toBeGreaterThanOrEqual(1)
        expect(perRow).toBeLessThanOrEqual(n)
      }
    })
  })
})
