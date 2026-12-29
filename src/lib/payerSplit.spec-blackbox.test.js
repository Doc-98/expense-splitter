import { describe, expect, it } from 'vitest'
import { formatMoney } from './currency'
import {
  choiceFromPayers,
  onePayer,
  payerAmounts,
  payerGap,
  payerHint,
  payerNames,
  payersAreValid,
  payersToSave,
} from './payerSplit'

const eur = (n) => formatMoney(n, 'EUR')
const NAMES = { you: 'You', marta: 'Marta', luca: 'Luca', sofia: 'Sofia' }
const nameOf = (id) => NAMES[id] ?? id

describe('payerSplit (black-box refunds and public surface)', () => {
  describe('onePayer, choiceFromPayers, and payerNames', () => {
    it('builds a single-payer choice with no typed amounts', () => {
      expect(onePayer('you')).toEqual({ ids: ['you'], typed: {} })
    })

    it('reconstructs a choice from saved payers including negative refund amounts', () => {
      const choice = choiceFromPayers([
        { member_id: 'you', amount: -6 },
        { member_id: 'marta', amount: -4 },
      ])
      expect(choice.ids).toEqual(['you', 'marta'])
      expect(payerAmounts(choice, -10)).toEqual({ you: -6, marta: -4 })
    })

    it('formats payer names for one, two, and three or more people', () => {
      expect(payerNames(['you'], nameOf)).toBe('You')
      expect(payerNames(['you', 'marta'], nameOf)).toBe('You and Marta')
      expect(payerNames(['you', 'marta', 'luca'], nameOf)).toBe('3 people')
    })
  })

  describe('payerAmounts', () => {
    it('splits a -€10.00 refund evenly between two payers when nothing is typed', () => {
      expect(payerAmounts({ ids: ['you', 'marta'], typed: {} }, -10)).toEqual({
        you: -5,
        marta: -5,
      })
    })

    it('splits a -€10.00 refund across three payers so the cents sum to -10.00', () => {
      const amounts = payerAmounts({ ids: ['you', 'marta', 'luca'], typed: {} }, -10)
      const values = Object.values(amounts)
      const centsSum = values.reduce((sum, v) => sum + Math.round(v * 100), 0)
      expect(centsSum).toBe(-1000)
      expect([...values].sort((a, b) => a - b)).toEqual([-3.34, -3.33, -3.33])
    })

    it('splits positive €10.00 across three payers as 3.34, 3.33, 3.33', () => {
      const amounts = payerAmounts({ ids: ['you', 'marta', 'luca'], typed: {} }, 10)
      expect(Object.values(amounts).sort((a, b) => b - a)).toEqual([3.34, 3.33, 3.33])
    })

    it('handles uneven positive edge cases from the brief', () => {
      expect(
        payerAmounts({ ids: ['you', 'marta', 'luca'], typed: { you: '30' } }, 48),
      ).toEqual({ you: 30, marta: 9, luca: 9 })

      expect(
        payerAmounts({ ids: ['you', 'marta'], typed: { you: '50' } }, 48),
      ).toEqual({ you: 50, marta: 0 })
    })

    it('supports sums in typed amounts for refunds and positive bills', () => {
      expect(
        payerAmounts({ ids: ['you', 'marta'], typed: { you: '-4-2' } }, -10),
      ).toEqual({ you: -6, marta: -4 })

      expect(
        payerAmounts({ ids: ['you', 'marta'], typed: { you: '10+5' } }, 48),
      ).toEqual({ you: 15, marta: 33 })
    })

    it('gives the untyped payer 0 (never -0) when another typed the full or excess refund', () => {
      const exact = payerAmounts({ ids: ['you', 'marta'], typed: { you: '-10' } }, -10)
      expect(exact.you).toBe(-10)
      expect(exact.marta).toBe(0)
      expect(Object.is(exact.marta, -0)).toBe(false)

      const over = payerAmounts({ ids: ['you', 'marta'], typed: { you: '-12' } }, -10)
      expect(over.you).toBe(-12)
      expect(over.marta).toBe(0)
      expect(Object.is(over.marta, -0)).toBe(false)
    })

    it('does not leave negative zero for values that round to zero', () => {
      const amounts = payerAmounts({ ids: ['you', 'marta'], typed: { you: '-0.001' } }, -10)
      expect(eur(amounts.you)).toBe('€0.00')
      expect(eur(amounts.you)).not.toContain('-')
    })
  })

  describe('payerGap', () => {
    it('returns 0 with one payer or no total', () => {
      expect(payerGap(onePayer('you'), -10)).toBe(0)
      expect(payerGap({ ids: ['you', 'marta'], typed: { you: '-6' } }, 0)).toBe(0)
      expect(payerGap({ ids: ['you', 'marta'], typed: { you: '-6' } }, null)).toBe(0)
    })

    it('returns positive when still to share out and negative when too much, including for refunds', () => {
      expect(
        payerGap({ ids: ['you', 'marta'], typed: { you: '-6', marta: '0' } }, -10),
      ).toBeCloseTo(4, 2)

      expect(
        payerGap({ ids: ['you', 'marta'], typed: { you: '-12' } }, -10),
      ).toBeCloseTo(-2, 2)

      expect(
        payerGap({ ids: ['you', 'marta'], typed: { you: '-6', marta: '-6' } }, -10),
      ).toBeCloseTo(-2, 2)

      expect(
        payerGap({ ids: ['you', 'marta'], typed: { you: '-6' } }, -10),
      ).toBe(0)

      expect(
        payerGap({ ids: ['you', 'marta'], typed: { you: '50' } }, 48),
      ).toBeCloseTo(-2, 2)

      expect(
        payerGap({ ids: ['you', 'marta'], typed: { you: '20', marta: '0' } }, 48),
      ).toBeCloseTo(28, 2)
    })
  })

  describe('payersAreValid', () => {
    it('accepts empty text, numbers, negative amounts, and sums', () => {
      expect(payersAreValid({ ids: ['you', 'marta'], typed: {} })).toBe(true)
      expect(payersAreValid({ ids: ['you', 'marta'], typed: { you: '-10', marta: '' } })).toBe(true)
      expect(payersAreValid({ ids: ['you', 'marta'], typed: { you: '-4-2', marta: '10+5' } })).toBe(true)
    })

    it('rejects non-numeric typed text', () => {
      expect(payersAreValid({ ids: ['you', 'marta'], typed: { you: 'abc' } })).toBe(false)
    })
  })

  describe('payerHint', () => {
    it('handles single payer, invalid text, and zero total', () => {
      expect(payerHint(onePayer('you'), -10, eur)).toBe('Tap everyone who paid.')
      expect(
        payerHint({ ids: ['you', 'marta'], typed: { you: 'nope' } }, -10, eur),
      ).toBe("That amount isn't a number.")
      expect(
        payerHint({ ids: ['you', 'marta'], typed: {} }, 0, eur),
      ).toBe('Split equally between them, once the bill has a total.')
    })

    it('formats refund hints with the minus before the symbol', () => {
      expect(payerHint({ ids: ['you', 'marta'], typed: {} }, -10, eur)).toBe(
        'Adds up to -€10.00.',
      )
      expect(
        payerHint({ ids: ['you', 'marta'], typed: { you: '-6' } }, -10, eur),
      ).toBe('Adds up to -€10.00.')
      expect(
        payerHint({ ids: ['you', 'marta'], typed: { you: '-6', marta: '0' } }, -10, eur),
      ).toBe('€4.00 still to share out.')
      expect(
        payerHint({ ids: ['you', 'marta'], typed: { you: '-12' } }, -10, eur),
      ).toBe('€2.00 too much.')
    })

    it('formats positive hints including the €48.00 edge case', () => {
      expect(
        payerHint({ ids: ['you', 'marta'], typed: { you: '50' } }, 48, eur),
      ).toBe('€2.00 too much.')
      expect(
        payerHint({ ids: ['you', 'marta'], typed: { you: '20', marta: '0' } }, 48, eur),
      ).toBe('€28.00 still to share out.')
      expect(
        payerHint({ ids: ['you', 'marta'], typed: {} }, 48, eur),
      ).toBe('Adds up to €48.00.')
    })

    it('never shows a minus sign for a zero or rounding-to-zero gap', () => {
      const hint = payerHint(
        { ids: ['you', 'marta'], typed: { you: '-6', marta: '-3.999' } },
        -10,
        eur,
      )
      expect(hint).not.toContain('-€0.00')
      expect(hint).not.toContain('€-')
    })
  })

  describe('payersToSave', () => {
    it('saves a refund as one payer when one person typed the full -€10.00', () => {
      expect(
        payersToSave({ ids: ['you', 'marta'], typed: { you: '-10' } }, -10),
      ).toEqual({ paidBy: 'you', payers: [] })
    })

    it('omits anyone who paid 0 from saved payers', () => {
      expect(
        payersToSave(
          { ids: ['you', 'marta', 'luca'], typed: { you: '-6', marta: '-4', luca: '0' } },
          -10,
        ),
      ).toEqual({
        paidBy: null,
        payers: [
          { member_id: 'you', amount: -6 },
          { member_id: 'marta', amount: -4 },
        ],
      })
    })

    it('saves a positive bill as one payer when one person typed the whole €48.00', () => {
      expect(
        payersToSave({ ids: ['you', 'marta'], typed: { you: '48' } }, 48),
      ).toEqual({ paidBy: 'you', payers: [] })
    })

    it('saves multiple refund payers with paidBy null', () => {
      expect(payersToSave({ ids: ['you', 'marta'], typed: {} }, -10)).toEqual({
        paidBy: null,
        payers: [
          { member_id: 'you', amount: -5 },
          { member_id: 'marta', amount: -5 },
        ],
      })
    })
  })
})
