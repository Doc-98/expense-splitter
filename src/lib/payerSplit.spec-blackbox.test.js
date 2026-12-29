import { describe, expect, it } from 'vitest'
import {
  choiceFromPayers,
  onePayer,
  payerAmounts,
  payerGap,
  payerHint,
  payerNames,
  payersToSave,
} from './payerSplit'

const NAMES = { you: 'You', marta: 'Marta', luca: 'Luca', sofia: 'Sofia' }
const nameOf = (id) => NAMES[id] ?? id
const eur = (n) => `€${Math.abs(n).toFixed(2)}`
const signedEur = (n) => `${n < 0 ? '-' : ''}€${Math.abs(n).toFixed(2)}`

describe('payerSplit (black-box)', () => {
  describe('onePayer and choiceFromPayers', () => {
    it('builds a single-payer choice with nothing typed', () => {
      expect(onePayer('you')).toEqual({ ids: ['you'], typed: {} })
    })

    it('rebuilds a choice from saved bill_payers rows with amounts as text', () => {
      const choice = choiceFromPayers([
        { member_id: 'you', amount: 30 },
        { member_id: 'marta', amount: '18.50' },
      ])
      expect(choice.ids).toEqual(['you', 'marta'])
      expect(payerAmounts(choice, 48.5)).toEqual({ you: 30, marta: 18.5 })
    })

    it('handles an empty payer list safely', () => {
      const choice = choiceFromPayers([])
      expect(choice.ids).toEqual([])
      expect(choice.typed).toEqual({})
    })
  })

  describe('payerAmounts', () => {
    it('gives the whole total to a single payer', () => {
      expect(payerAmounts(onePayer('you'), 48)).toEqual({ you: 48 })
    })

    it('splits €10.00 across three untyped payers as €3.34, €3.33, €3.33', () => {
      expect(payerAmounts({ ids: ['you', 'marta', 'luca'], typed: {} }, 10)).toEqual({
        you: 3.34,
        marta: 3.33,
        luca: 3.33,
      })
    })

    it('shares the remainder equally among untyped payers (€48.00, you typed 30 -> €30, €9, €9)', () => {
      expect(payerAmounts({ ids: ['you', 'marta', 'luca'], typed: { you: '30' } }, 48)).toEqual({
        you: 30,
        marta: 9,
        luca: 9,
      })
    })

    it('clamps untyped payers to €0 when typed amounts exceed the total', () => {
      expect(payerAmounts({ ids: ['you', 'marta'], typed: { you: '50' } }, 48)).toEqual({
        you: 50,
        marta: 0,
      })
    })

    it('accepts sum expressions and comma decimals in typed amounts', () => {
      expect(payerAmounts({ ids: ['you', 'marta'], typed: { you: '10+5', marta: '12,50' } }, 27.5)).toEqual({
        you: 15,
        marta: 12.5,
      })
    })

    it('splits a refund (-€10.00) equally across two payers (-€5.00 each)', () => {
      expect(payerAmounts({ ids: ['you', 'marta'], typed: {} }, -10)).toEqual({
        you: -5,
        marta: -5,
      })
    })

    it('splits an uneven refund (-€10.00) across three payers so it sums back to -€10.00', () => {
      const amounts = payerAmounts({ ids: ['you', 'marta', 'luca'], typed: {} }, -10)
      const sum = Math.round((amounts.you + amounts.marta + amounts.luca) * 100) / 100
      expect(sum).toBe(-10)
    })

    it('handles no total with nothing typed', () => {
      const amounts = payerAmounts({ ids: ['you', 'marta'], typed: {} }, 0)
      expect(amounts.you).toBe(0)
      expect(amounts.marta).toBe(0)
    })
  })

  describe('payerGap', () => {
    it('is 0 with one payer even if something is typed', () => {
      expect(payerGap({ ids: ['you'], typed: { you: '10' } }, 48)).toBe(0)
    })

    it('is 0 when there is no total', () => {
      expect(payerGap({ ids: ['you', 'marta'], typed: { you: '10', marta: '5' } }, 0)).toBe(0)
      expect(payerGap({ ids: ['you', 'marta'], typed: { you: '10' } }, null)).toBe(0)
    })

    it('is positive when typed amounts leave money still to share out', () => {
      expect(payerGap({ ids: ['you', 'marta'], typed: { you: '10', marta: '10' } }, 48)).toBe(28)
    })

    it('is negative when typed amounts exceed the total', () => {
      expect(payerGap({ ids: ['you', 'marta'], typed: { you: '50' } }, 48)).toBe(-2)
      expect(payerGap({ ids: ['you', 'marta'], typed: { you: '30', marta: '20' } }, 48)).toBe(-2)
    })

    it('is 0 when untyped payers absorb the remainder or typed sums match the total', () => {
      expect(payerGap({ ids: ['you', 'marta', 'luca'], typed: { you: '30' } }, 48)).toBe(0)
      expect(payerGap({ ids: ['you', 'marta'], typed: { you: '10+5', marta: '33' } }, 48)).toBe(0)
    })

    it('is 0 for balanced refunds and non-zero for mismatched refunds', () => {
      expect(payerGap({ ids: ['you', 'marta'], typed: {} }, -10)).toBe(0)
      expect(payerGap({ ids: ['you', 'marta'], typed: { you: '-6', marta: '-6' } }, -10)).toBe(2)
    })
  })

  describe('payerHint', () => {
    it('returns the single-payer instruction', () => {
      expect(payerHint(onePayer('you'), 48, eur)).toBe('Tap everyone who paid.')
    })

    it('explains equal splitting when there is no total yet', () => {
      expect(payerHint({ ids: ['you', 'marta'], typed: {} }, 0, eur)).toBe(
        'Split equally between them, once the bill has a total.'
      )
    })

    it('reports when amounts add up to the total', () => {
      expect(payerHint({ ids: ['you', 'marta'], typed: { you: '30' } }, 48, signedEur)).toBe(
        'Adds up to €48.00.'
      )
    })

    it('reports how much is still to share out', () => {
      expect(payerHint({ ids: ['you', 'marta'], typed: { you: '10', marta: '10' } }, 48, signedEur)).toBe(
        '€28.00 still to share out.'
      )
    })

    it('reports how much is over the total', () => {
      expect(payerHint({ ids: ['you', 'marta'], typed: { you: '50' } }, 48, signedEur)).toBe(
        '€2.00 too much.'
      )
    })
  })

  describe('payerNames', () => {
    it('formats one, two and three or more payers', () => {
      expect(payerNames(['you'], nameOf)).toBe('You')
      expect(payerNames(['you', 'marta'], nameOf)).toBe('You and Marta')
      expect(payerNames(['you', 'marta', 'luca'], nameOf)).toBe('3 people')
      expect(payerNames(['you', 'marta', 'luca', 'sofia'], nameOf)).toBe('4 people')
    })
  })

  describe('payersToSave', () => {
    it('saves a single payer in paidBy with empty payers list', () => {
      expect(payersToSave(onePayer('you'), 48)).toEqual({ paidBy: 'you', payers: [] })
    })

    it('collapses two payers to paidBy when one paid the entire total and the other paid 0', () => {
      expect(payersToSave({ ids: ['you', 'marta'], typed: { you: '48' } }, 48)).toEqual({
        paidBy: 'you',
        payers: [],
      })
    })

    it('drops anyone who paid nothing when three people were selected and two paid', () => {
      expect(payersToSave({ ids: ['you', 'marta', 'luca'], typed: { you: '30', marta: '18', luca: '0' } }, 48)).toEqual({
        paidBy: null,
        payers: [
          { member_id: 'you', amount: 30 },
          { member_id: 'marta', amount: 18 },
        ],
      })
    })

    it('saves multiple non-zero payers with paidBy null', () => {
      expect(payersToSave({ ids: ['you', 'marta', 'luca'], typed: { you: '30' } }, 48)).toEqual({
        paidBy: null,
        payers: [
          { member_id: 'you', amount: 30 },
          { member_id: 'marta', amount: 9 },
          { member_id: 'luca', amount: 9 },
        ],
      })
    })

    it('keeps negative refund amounts as payers', () => {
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
