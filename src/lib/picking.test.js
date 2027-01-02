import { describe, expect, it } from 'vitest'
import {
  decidedLine,
  forEveryoneLine,
  isCounted,
  leftItems,
  leftName,
  leftOf,
  lineFor,
  partOf,
  pickedBy,
  progress,
  rowSays,
  unfinishedLine,
  usuallyForEveryone,
  waitingLine,
  whoShares,
  withDone,
  withPick,
} from './picking'

const person = (id, name, more) => ({ id, name, account: true, active: true, status: 'none', unsigned: false, free: true, ...more })
const item = (id, name, price, quantity = 1, more) => ({ id, name, price, quantity, state: 'open', picks: {}, shares: {}, ...more })
// Bread, six beers, cheese by weight, milk for everyone, and a discount.
const bill = (more) => ({
  phase: 'picking',
  live: true,
  bill: { title: 'Market', currency: 'EUR', total: 23, payers: [{ id: 'a', name: 'Alex' }] },
  people: [person('a', 'Alex'), person('b', 'Marta'), person('g', 'Franco', { account: false })],
  items: [
    item('bread', 'Bread', 3),
    item('beer', 'Beer', 12, 6),
    item('cheese', 'Cheese', 6, 0.75),
    item('milk', 'Milk', 3, 2, { state: 'everyone' }),
    item('off', 'Discount', -1, 1, { state: 'everyone' }),
  ],
  ...more,
})
const at = (picking, id) => picking.items.find((it) => it.id === id)
const format = (n) => `€${n.toFixed(2)}`
const partsOf = (picking) => picking.people.map((p) => partOf(picking, p.id))

describe('picking', () => {
  it('counts whole pieces only, not weights or grams', () => {
    expect([2, 6, 999, '6'].map(isCounted)).toEqual([true, true, true, true])
    expect([1, 0.75, 1000, 2.5, null].map(isCounted)).toEqual([false, false, false, false, false])
  })

  it('knows what is left', () => {
    let p = bill()
    expect(leftItems(p).map((it) => it.id)).toEqual(['bread', 'beer', 'cheese'])
    p = withPick(p, 'beer', 'a', 2)
    expect(leftOf(at(p, 'beer'))).toBe(4)
    expect(leftName(at(p, 'beer'))).toBe('Beer, 4 of 6')
    p = withPick(p, 'bread', 'a', 1)
    expect(leftOf(at(p, 'bread'))).toBe(0)
    expect(leftName(at(p, 'cheese'))).toBe('Cheese')
  })

  it('splits one item equally between whoever picks it', () => {
    let p = withPick(bill(), 'bread', 'a', 1)
    expect(pickedBy(p, 'a')).toBe(3.67)
    p = withPick(p, 'bread', 'b', 1)
    expect(pickedBy(p, 'a')).toBe(2.17)
    expect(pickedBy(p, 'g')).toBe(0.67)
  })

  it('never gives more pieces than there are', () => {
    let p = withPick(bill(), 'beer', 'a', 2)
    p = withPick(p, 'beer', 'b', 9)
    expect(at(p, 'beer').picks).toEqual({ a: 2, b: 4 })
    expect(withPick(p, 'beer', 'g', 1)).toBe(p)
    expect(at(withPick(p, 'beer', 'a', -2), 'beer').picks).toEqual({ b: 4 })
    expect(at(withPick(bill(), 'cheese', 'a', 5), 'cheese').picks).toEqual({ a: 1 })
  })

  it('leaves what is for everyone or split by hand alone', () => {
    const p = bill()
    expect(withPick(p, 'milk', 'a', 1)).toBe(p)
    expect(withPick(p, 'gone', 'a', 1)).toBe(p)
  })

  it('adds up to the bill whatever has been picked', () => {
    let p = bill()
    expect(partsOf(p)).toEqual([7.67, 7.67, 7.67])
    for (const [id, who, units] of [['bread', 'a', 1], ['beer', 'b', 2], ['beer', 'g', 1], ['cheese', 'g', 1], ['bread', 'b', 1]]) {
      p = withPick(p, id, who, units)
      const sum = partsOf(p).reduce((a, b) => a + b, 0)
      expect(Math.abs(sum - 23)).toBeLessThan(0.02)
    }
  })

  it('takes a split made by hand as it is', () => {
    const p = bill({ items: [item('cheese', 'Cheese', 6, 1, { state: 'decided', shares: { a: 2, b: 1 } })] })
    expect(partsOf(p)).toEqual([4, 2, 0])
    expect(leftItems(p)).toEqual([])
    expect(decidedLine(p)).toBe('Already split by hand: Cheese.')
  })

  it('still adds up when more is picked than a corrected quantity', () => {
    const p = bill({ items: [item('beer', 'Beer', 6, 2, { picks: { a: 3, b: 1 } })] })
    expect(partsOf(p)).toEqual([4.5, 1.5, 0])
  })

  it('counts nobody as done who changes something', () => {
    let p = withDone(bill(), 'a', true)
    expect(progress(p)).toBe('1 of 3 has picked')
    expect(waitingLine(p)).toBe('Waiting for 2 more people')
    p = withDone(p, 'b', true)
    expect(progress(p)).toBe('2 of 3 have picked')
    expect(waitingLine(p)).toBe('Waiting for 1 more person')
    p = withPick(p, 'bread', 'a', 1)
    expect(progress(p)).toBe('1 of 3 has picked')
    p = ['a', 'b', 'g'].reduce((q, id) => withDone(q, id, true), p)
    expect(progress(p)).toBe('everybody has picked')
    expect(waitingLine(p)).toBe('Everybody has picked')
  })

  it('does not wait for somebody who left the group', () => {
    const p = bill({ people: [person('a', 'Alex', { status: 'done' }), person('b', 'Marta', { active: false })] })
    expect(waitingLine(p)).toBe('Everybody has picked')
  })

  it('says on a line who else has it, and what is left', () => {
    let p = withPick(bill(), 'bread', 'b', 1)
    expect(lineFor(p, at(p, 'bread'), 'a', 'a')).toMatchObject({ mine: 0, note: 'Marta', cost: 3 })
    p = withPick(p, 'bread', 'a', 1)
    expect(lineFor(p, at(p, 'bread'), 'a', 'a')).toMatchObject({ mine: 1, note: 'with Marta', cost: 1.5, price: 3 })
    expect(lineFor(p, at(p, 'bread'), 'b', 'a').note).toBe('with you')
    p = withPick(p, 'beer', 'b', 6)
    expect(lineFor(p, at(p, 'beer'), 'a', 'a')).toMatchObject({ note: 'all taken', full: true })
    expect(lineFor(p, at(p, 'beer'), 'b', 'a')).toMatchObject({ full: false, left: 0, mine: 6, cost: 12 })
    expect(lineFor(p, at(p, 'cheese'), 'a', 'a').note).toBe('')
  })

  it('says what is for everyone', () => {
    expect(forEveryoneLine(bill(), format)).toBe('2 things for everyone: Milk and Discount. €0.67 each.')
    expect(forEveryoneLine(bill({ items: [] }), format)).toBeNull()
  })

  it('ticks what was for everyone last time, and discounts', () => {
    const items = [
      { id: '1', name: 'Milk', total_price: 3 },
      { id: '2', name: 'Oat drink', printed_name: 'OAT DR 1L', total_price: 2 },
      { id: '3', name: 'Discount', total_price: -1 },
      { id: '4', name: 'Beer', total_price: 6 },
    ]
    const usual = [
      { name: ' milk ', everyone: true },
      { name: 'Oat milk', printed_name: 'oat dr 1l', everyone: true },
      { name: 'Beer', everyone: false },
      { name: 'beer', everyone: true },
    ]
    expect(usuallyForEveryone(items, usual)).toEqual({ ids: ['1', '2', '3'], likeLastTime: true })
    expect(usuallyForEveryone(items, [])).toEqual({ ids: ['3'], likeLastTime: false })
  })

  it('starts with who shares the bill, or everybody', () => {
    const shared = (...ids) => ({ item_shares: ids.map((member_id) => ({ member_id })) })
    expect(whoShares([shared('a'), shared('a', 'b')], ['a', 'b', 'c'])).toEqual(['a', 'b'])
    expect(whoShares([shared('a'), shared()], ['a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
  })

  it('says on the group page where a bill is', () => {
    const at6 = { phase: 'picking', people: 6, done: 2, waiting: 4, left: 5 }
    expect(rowSays({ ...at6, me: 'none' })).toMatchObject({ label: 'Pick yours', note: '2 of 6 have picked', to: 'pick' })
    expect(rowSays({ ...at6, me: 'some' })).toMatchObject({ label: 'Finish yours', to: 'pick' })
    expect(rowSays({ ...at6, me: 'done' })).toMatchObject({ label: 'Waiting for 4', note: 'you’ve picked', to: 'pick' })
    expect(rowSays({ ...at6, me: null })).toMatchObject({ label: 'Waiting for 4', note: '2 of 6 have picked' })
    expect(rowSays({ ...at6, phase: 'checking', done: 6, waiting: 0, left: 3, me: 'done' })).toMatchObject({ label: '3 to check', note: 'all have picked', to: 'bill' })
    expect(rowSays({ ...at6, phase: 'checking', me: 'none' }).note).toBe('2 of 6 have picked')
  })

  it('says which bills can still change a balance', () => {
    expect(unfinishedLine([])).toBeNull()
    expect(unfinishedLine(['Market'])).toBe('Market isn’t finished yet, so this can still change.')
    expect(unfinishedLine(['Market', 'Pizza'])).toBe('Market and Pizza aren’t finished yet, so this can still change.')
  })
})
