// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { billsByCategory, chosenHere, inParts, moveBills, toGoBackTo, toReceipts, totalOf, withoutGone } from './receipts'

const categories = [
  { id: 'eat', name: 'Eating out' },
  { id: 'food', name: 'Groceries' },
]
let day = 0
const bill = (id, title, over = {}) => ({
  id,
  title,
  note: null,
  category_id: null,
  created_at: new Date(Date.UTC(2026, 0, ++day)).toISOString(),
  paid_by: 'a',
  bill_payers: [],
  items: [{ total_price: '10.00', category_id: null, item_shares: [{ member_id: 'a', shares: 1 }, { member_id: 'b', shares: 1 }] }],
  ...over,
})
const from = (category) => ({ note: `Imported from Splitwise (${category})` })
const brief = (receipts) => receipts.map((r) => [r.name, r.category, r.bills.map((b) => b.id).join(''), r.ask])

describe('toReceipts', () => {
  it('asks about names nothing is known of, the one with the most bills first', () => {
    const receipts = toReceipts([bill('1', 'Iliad'), bill('2', ' Amazon  prime'), bill('3', 'AMAZON PRIME')], categories)
    expect(brief(receipts)).toEqual([
      ['Amazon  prime', null, '32', true],
      ['Iliad', null, '1', true],
    ])
  })

  it("goes by each bill's own Splitwise category, also for bills with one name", () => {
    const receipts = toReceipts(
      [bill('1', 'Coop', from('Groceries')), bill('2', 'Coop', from('Dining out')), bill('3', 'Coop')],
      categories
    )
    // The two disagree, so the third is asked about.
    expect(brief(receipts)).toEqual([
      ['Coop', null, '3', true],
      ['Coop', 'food', '1', false],
      ['Coop', 'eat', '2', false],
    ])
    expect(receipts[2].why).toEqual({ from: 'splitwise', name: 'Dining out' })
  })

  it('goes by other bills of the name when they agree', () => {
    const receipts = toReceipts([bill('1', 'Lidl', { category_id: 'food' }), bill('2', 'lidl'), bill('3', 'Lidl')], categories)
    expect(brief(receipts)).toEqual([['lidl', 'food', '32', false]])
    expect(receipts[0].why).toEqual({ from: 'others' })
  })

  it('asks when other bills of the name are in several categories', () => {
    const receipts = toReceipts(
      [bill('1', 'Bar', { category_id: 'food' }), bill('2', 'Bar', { category_id: 'eat' }), bill('3', 'Bar')],
      categories
    )
    expect(brief(receipts)).toEqual([['Bar', null, '3', true]])
  })

  it('goes by the items when they all have one category', () => {
    const [receipt] = toReceipts([bill('1', 'Shop', { items: [{ total_price: 4, category_id: 'food' }] })], categories)
    expect(receipt).toMatchObject({ category: 'food', ask: false, why: { from: 'items' } })
  })

  it('takes nothing from a category that is gone, or from bills without a name', () => {
    const receipts = toReceipts(
      [bill('1', 'Gym', { category_id: 'old' }), bill('2', 'Gym'), bill('3', '', { category_id: 'food' }), bill('4', ' ')],
      categories
    )
    expect(brief(receipts)).toEqual([
      ['Gym', null, '2', true],
      ['Untitled bill', null, '4', true],
    ])
  })

  it('goes on from what was chosen before', () => {
    const bills = [bill('1', 'Amazon'), bill('2', 'Amazon'), bill('3', 'Lidl', from('Groceries'))]
    const receipts = toReceipts(bills, categories, new Map([['2', 'eat'], ['3', null], ['1', 'deleted']]))
    expect(brief(receipts)).toEqual([
      ['Amazon', null, '1', true],
      ['Amazon', 'eat', '2', true],
      ['Lidl', null, '3', false],
    ])
    expect(receipts.map((r) => r.own)).toEqual([false, true, true])
  })

  it('reads who paid and who it was for', () => {
    const [receipt] = toReceipts(
      [bill('1', 'X', { paid_by: null, bill_payers: [{ member_id: 'a', amount: 3 }, { member_id: 'b', amount: 7 }, { member_id: 'c', amount: 0 }] })],
      categories
    )
    expect(receipt.bills[0]).toMatchObject({ total: 10, paidBy: ['a', 'b'], sharedBy: ['a', 'b'] })
  })
})

describe('moveBills', () => {
  const start = () => toReceipts([bill('1', 'Amazon'), bill('2', 'Amazon'), bill('3', 'Amazon'), bill('4', 'Iliad')], categories)

  it('moves a whole receipt', () => {
    const before = start()
    const { receipts, moved, id } = moveBills(before, 0, [], 'eat')
    expect([moved, id]).toEqual([3, 0])
    expect(brief(receipts)[0]).toEqual(['Amazon', 'eat', '321', true])
    expect(before[0].category).toBe(null)
  })

  it('splits some off beside the rest, and joins them up again', () => {
    const split = moveBills(start(), 0, ['1', '3'], 'eat')
    expect(brief(split.receipts)).toEqual([
      ['Amazon', null, '2', true],
      ['Amazon', 'eat', '31', true],
      ['Iliad', null, '4', true],
    ])
    expect(split.id).toBe(2)
    const joined = moveBills(split.receipts, 0, [], 'eat')
    expect(brief(joined.receipts)[0]).toEqual(['Amazon', 'eat', '321', true])
    expect([joined.receipts.length, joined.moved, joined.id]).toEqual([2, 1, 2])
  })

  it('counts every bill ticked as the whole receipt', () => {
    expect(moveBills(start(), 0, ['1', '2', '3'], 'eat').receipts).toHaveLength(2)
  })

  it('keeps what was asked about apart from what had an answer', () => {
    const receipts = toReceipts(
      [bill('1', 'Coop', from('Groceries')), bill('2', 'Coop', from('Dining out')), bill('3', 'Coop')],
      categories
    )
    expect(moveBills(receipts, 0, [], 'food').receipts).toHaveLength(3)
  })

  it('changes nothing when they are there already', () => {
    const before = start()
    expect(moveBills(before, 0, ['1'], null)).toEqual({ receipts: before, moved: 0, id: 0 })
  })
})

it('gives what to save, and what to go on from', () => {
  const receipts = toReceipts([bill('1', 'Amazon'), bill('2', 'Amazon'), bill('3', 'Lidl', from('Dining out'))], categories)
  const { receipts: next } = moveBills(receipts, 0, ['1'], 'eat')
  expect(billsByCategory(next)).toEqual(new Map([['eat', ['1', '3']]]))
  expect(chosenHere(next)).toEqual(new Map([['1', 'eat']]))
  expect(totalOf(next[0].bills)).toBe(10)
})

it('leaves everything as it is when none of the bills to move are on the receipt', () => {
  const receipts = [{ id: 0, key: 'a', name: 'A', category: null, ask: true, own: false, bills: [{ id: '1' }, { id: '2' }] }]
  expect(moveBills(receipts, 0, ['elsewhere'], 'food')).toEqual({ receipts, moved: 0, id: 0 })
})

describe('after saving didn’t go as planned', () => {
  const at = (id, key, category, ids, more) => ({
    id, key, name: key, category, ask: true, own: true, why: null, bills: ids.map((b) => ({ id: b, at: `2026-01-0${b}` })), ...more,
  })
  const shown = (receipts) => receipts.map((r) => [r.key, r.category, r.ask, r.bills.map((b) => b.id).join('')])

  it('asks again about what was going to a deleted category, on one receipt per name', () => {
    const receipts = [
      at(0, 'amazon', null, ['1', '3']),
      at(1, 'amazon', 'food', ['2']),
      at(2, 'sofa', 'food', ['4'], { ask: false, own: false, why: { from: 'splitwise', name: 'Food' } }),
      at(3, 'lamp', 'home', ['5']),
    ]
    const left = withoutGone(receipts, [{ id: 'home' }])
    expect(shown(left)).toEqual([['amazon', null, true, '321'], ['sofa', null, true, '4'], ['lamp', 'home', true, '5']])
    expect(left[1]).toMatchObject({ own: false, why: null })
  })

  it('goes back to everything as it was, with what was changed since, and without what others sorted', () => {
    const before = [at(0, 'amazon', 'home', ['1', '2', '3']), at(1, 'bar', 'food', ['4']), at(2, 'cafe', null, ['5'])]
    const now = [at(0, 'amazon', 'health', ['2']), at(3, 'amazon', 'home', ['3']), at(2, 'cafe', null, ['5'])]
    const back = toGoBackTo(before, now, new Set(['4']))
    expect(shown(back)).toEqual([['amazon', 'home', true, '31'], ['cafe', null, true, '5'], ['amazon', 'health', true, '2']])
    expect(new Set(back.map((r) => r.id)).size).toBe(3)
  })
})

describe('inParts', () => {
  const one = (id, at, total, who) => ({ id, at, total, paidBy: [who] })
  const bills = [one('1', '2026-03-09', 10, 'You'), one('2', '2026-03-01', 9.99, 'Bob'), one('3', '2026-02-01', 50, 'Ann'), one('4', '2026-01-01', 30, 'You')]
  const say = { payer: (b) => b.paidBy[0], month: (at) => at.slice(0, 7) }
  const parts = (order, more) => inParts(bills, order, { ...say, ...more }).map((p) => [p.name, p.bills.map((b) => b.id).join('')])

  it('by month, newest first', () => {
    expect(parts('Date')).toEqual([['2026-03', '12'], ['2026-02', '3'], ['2026-01', '4']])
  })
  it('by amount, smallest first', () => {
    expect(parts('Amount')).toEqual([['Under €10', '2'], ['€10 to €25', '1'], ['€25 to €50', '4'], ['€50 and over', '3']])
    expect(parts('Amount', { currency: { code: 'JPY', symbol: '¥' } })).toEqual([['Under ¥1,000', '2143']])
  })
  it('by who paid, the reader first', () => {
    expect(parts('Who paid')).toEqual([['You paid', '14'], ['Ann paid', '3'], ['Bob paid', '2']])
  })
})
