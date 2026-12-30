import { describe, expect, it } from 'vitest'
import { formatMoney } from './currency'
import { choiceFromPayers, onePayer, payerAmounts, payerGap, payerHint, payerNames, payersAreValid, payersToSave } from './payerSplit'

const format = (n) => formatMoney(n)
const both = (typed = {}) => ({ ids: ['a', 'b'], typed })
const three = (typed = {}) => ({ ids: ['a', 'b', 'c'], typed })

describe('what each one paid', () => {
  it('is everything for one person, whatever the total', () => {
    expect(payerAmounts(onePayer('a'), 12.5)).toEqual({ a: 12.5 })
    expect(payersToSave(onePayer('a'), 0)).toEqual({ paidBy: 'a', payers: [] })
  })

  it('is equal until typed, down to the cent', () => {
    const amounts = payerAmounts(three(), 10)
    expect(Object.values(amounts).sort()).toEqual([3.33, 3.33, 3.34])
    expect(payerGap(three(), 10)).toBe(0)
  })

  it('shares what is left among those with nothing typed', () => {
    expect(payerAmounts(both({ a: '30' }), 50)).toEqual({ a: 30, b: 20 })
    expect(payerAmounts(three({ a: '10+5' }), 50)).toEqual({ a: 15, b: 17.5, c: 17.5 })
  })

  it('leaves nothing below zero once past the total', () => {
    expect(payerAmounts(both({ a: '60' }), 50)).toEqual({ a: 60, b: 0 })
    expect(payerGap(both({ a: '60' }), 50)).toBe(-10)
  })

  it('works for a refund, which is negative', () => {
    expect(payerAmounts(both({ a: '-5' }), -20)).toEqual({ a: -5, b: -15 })
    expect(payerGap(both({ a: '-5', b: '-5' }), -20)).toBe(10)
    expect(payerGap(both({ a: '-15', b: '-15' }), -20)).toBe(-10)
    expect(Object.values(payerAmounts(three(), -10)).reduce((sum, n) => sum + n, 0)).toBeCloseTo(-10)
  })

  it('takes an emptied field as nothing typed', () => {
    expect(payerAmounts(both({ a: '30', b: ' ' }), 50)).toEqual({ a: 30, b: 20 })
    expect(payersAreValid(both({ b: '' }))).toBe(true)
  })

  it.each(['2o', '10+', '12.3.4'])("knows that %s isn't an amount, even when the rest adds up", (text) => {
    expect(payerGap(both({ b: text }), 50)).toBe(0)
    expect(payersAreValid(both({ b: text }))).toBe(false)
    expect(payerHint(both({ b: text }), 50, format)).toBe("That amount isn't a number.")
    expect(payersAreValid({ ids: ['b'], typed: { b: text } })).toBe(true)
  })
})

describe('what it says about them', () => {
  it('adds up, is short, or is too much', () => {
    expect(payerHint(onePayer('a'), 50, format)).toBe('Tap everyone who paid.')
    expect(payerHint(both(), 0, format)).toBe('Split equally between them, once the bill has a total.')
    expect(payerHint(both(), 50, format)).toBe('Adds up to €50.00.')
    expect(payerHint(both({ a: '10', b: '15' }), 50, format)).toBe('€25.00 still to share out.')
    expect(payerHint(both({ a: '40', b: '15' }), 50, format)).toBe('€5.00 too much.')
    expect(payerHint(both(), -10, format)).toBe('Adds up to -€10.00.')
  })

  it('names two and counts more', () => {
    const nameOf = (id) => ({ a: 'You', b: 'Marta' })[id]
    expect(payerNames(['a'], nameOf)).toBe('You')
    expect(payerNames(['a', 'b'], nameOf)).toBe('You and Marta')
    expect(payerNames(['a', 'b', 'c'], nameOf)).toBe('3 people')
  })
})

describe('as it is saved', () => {
  it('has a row for each when several paid', () => {
    expect(payersToSave(both({ a: '30' }), 50)).toEqual({
      paidBy: null,
      payers: [{ member_id: 'a', amount: 30 }, { member_id: 'b', amount: 20 }],
    })
  })

  it('is one person when the others paid nothing', () => {
    expect(payersToSave(both({ a: '50' }), 50)).toEqual({ paidBy: 'a', payers: [] })
    expect(payersToSave(both({ a: '-10' }), -10)).toEqual({ paidBy: 'a', payers: [] })
    expect(payersToSave(both({ a: '0' }), 50)).toEqual({ paidBy: 'b', payers: [] })
    expect(payersToSave(three({ a: '30', b: '20', c: '0' }), 50).payers.map((p) => p.member_id)).toEqual(['a', 'b'])
  })

  it('keeps saved amounts as facts when the total changes', () => {
    const choice = choiceFromPayers([{ member_id: 'a', amount: '20.00' }, { member_id: 'b', amount: 5 }])
    expect(choice).toEqual({ ids: ['a', 'b'], typed: { a: '20.00', b: '5.00' } })
    expect(payerGap(choice, 25)).toBe(0)
    expect(payerGap(choice, 30)).toBe(5)
  })
})
