import { describe, expect, it } from 'vitest'
import {
  countItems,
  facesPerRow,
  sharersLine,
  sharersNote,
  splitLine,
  totalReminder,
} from './splitWords'

const NAMES = { you: 'You', marta: 'Marta', luca: 'Luca', sam: 'Sam', sofia: 'Sofia' }
const nameOf = (id) => NAMES[id] ?? id
const eur = (n) => `${n < 0 ? '-' : ''}€${Math.abs(n).toFixed(2)}`

describe('splitWords (black-box)', () => {
  describe('countItems', () => {
    it('formats singular, plural and zero item counts', () => {
      expect(countItems(0)).toMatch(/0.*item/i)
      expect(countItems(1)).toMatch(/^1 item$/i)
      expect(countItems(3)).toMatch(/^3 items$/i)
    })
  })

  describe('splitLine', () => {
    it('describes 0, 1 (you / other), 2, 3 and 5 sharers per the brief', () => {
      expect(splitLine([], nameOf, 'you')).toBe('Nobody shares it yet')
      expect(splitLine(['you'], nameOf, 'you')).toBe('All yours')
      expect(splitLine(['marta'], nameOf, 'you')).toBe('All for Marta')
      expect(splitLine(['you', 'marta'], nameOf, 'you')).toBe('Split in two')
      expect(splitLine(['you', 'marta', 'luca'], nameOf, 'you')).toBe('Split three ways')
      expect(splitLine(['you', 'marta', 'luca', 'sam', 'sofia'], nameOf, 'you')).toBe('Split 5 ways')
    })

    it('uses the numeric phrasing for 4 people', () => {
      expect(splitLine(['you', 'marta', 'luca', 'sam'], nameOf, 'you')).toBe('Split 4 ways')
    })
  })

  describe('totalReminder', () => {
    it('returns null when nothing was typed', () => {
      expect(totalReminder('', 0, false, eur)).toBeNull()
      expect(totalReminder(null, 12, true, eur)).toBeNull()
      expect(totalReminder('   ', 0, false, eur)).toBeNull()
    })

    it('returns the reminder when no items have been added yet', () => {
      expect(totalReminder('48', 0, false, eur)).toBe('The items should add up to the €48.00 you typed.')
    })

    it('reports how much is still to add when items are below the typed total', () => {
      expect(totalReminder('48', 27.7, true, eur)).toBe('€20.30 of the €48.00 you typed is still to add.')
    })

    it('reports when items match the typed total exactly (handling float cents)', () => {
      expect(totalReminder('48', 48, true, eur)).toBe('Adds up to the €48.00 you typed.')
      expect(totalReminder('0.30', 0.1 + 0.2, true, eur)).toBe('Adds up to the €0.30 you typed.')
    })

    it('reports how much more than the typed total the items sum to', () => {
      expect(totalReminder('48', 50, true, eur)).toBe('€2.00 more than the €48.00 you typed.')
    })

    it('accepts sum expressions and comma decimals in the typed total', () => {
      expect(totalReminder('30+18', 48, true, eur)).toBe('Adds up to the €48.00 you typed.')
      expect(totalReminder('48,00', 50, true, eur)).toBe('€2.00 more than the €48.00 you typed.')
    })

    it('treats an item priced at €0.00 as having items', () => {
      expect(totalReminder('48', 0, true, eur)).toBe('€48.00 of the €48.00 you typed is still to add.')
    })
  })

  describe('sharersNote', () => {
    const three = ['you', 'marta', 'luca']
    const five = ['you', 'marta', 'luca', 'sam', 'sofia']

    it('returns empty string when everyone shares the item', () => {
      expect(sharersNote(three, three, nameOf)).toBe('')
    })

    it('returns "nobody yet" when nobody shares the item', () => {
      expect(sharersNote([], three, nameOf)).toBe('nobody yet')
    })

    it('names one or two sharers directly', () => {
      expect(sharersNote(['you'], three, nameOf)).toBe('You')
      expect(sharersNote(['you', 'marta'], five, nameOf)).toBe('You, Marta')
    })

    it('says "all but Sam" when only one person is left out of a group of 4+', () => {
      expect(sharersNote(['you', 'marta', 'luca', 'sofia'], five, nameOf)).toBe('all but Sam')
    })

    it('shows the count when three people share out of five', () => {
      expect(sharersNote(['you', 'marta', 'luca'], five, nameOf)).toBe('3 people')
    })
  })

  describe('sharersLine', () => {
    const three = ['you', 'marta', 'luca']

    it('handles nobody, everyone, just you, and subsets', () => {
      expect(sharersLine([], three, nameOf, 'you')).toBeTruthy()
      expect(sharersLine(three, three, nameOf, 'you')).toBeTruthy()
      expect(sharersLine(['you'], three, nameOf, 'you')).toMatch(/you/i)
      expect(sharersLine(['you', 'marta'], three, nameOf, 'you')).toMatch(/all but luca|marta/i)
    })
  })

  describe('facesPerRow', () => {
    it('returns a positive integer count for small and large groups', () => {
      for (const n of [1, 2, 3, 4, 5, 6, 8, 12]) {
        const perRow = facesPerRow(n)
        expect(Number.isInteger(perRow)).toBe(true)
        expect(perRow).toBeGreaterThan(0)
        expect(perRow).toBeLessThanOrEqual(n)
      }
    })
  })
})
