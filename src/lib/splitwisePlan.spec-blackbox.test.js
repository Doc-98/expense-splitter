// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { alreadyHere, maybeTwice, whoIsWho } from './splitwisePlan'

const billEntry = (overrides = {}) => ({
  key: 'k-bill-1',
  kind: 'bill',
  day: '2026-05-10',
  title: 'Pizza at Corner',
  category: 'Dining',
  cost: 3000,
  net: { Mara: 1500, Theo: -1500 },
  payer: 'Mara',
  shares: { Mara: 1500, Theo: 1500 },
  ...overrides,
})

const paymentEntry = (overrides = {}) => ({
  key: 'k-pay-1',
  kind: 'payment',
  day: '2026-05-12',
  title: 'Theo paid Mara',
  category: 'Payment',
  cost: 1500,
  net: { Mara: -1500, Theo: 1500 },
  payer: 'Theo',
  receiver: 'Mara',
  ...overrides,
})

const emptyHere = (overrides = {}) => ({
  byKey: new Map(),
  bills: [],
  payments: [],
  ...overrides,
})

const member = (id, name, active = true) => ({ id, userId: active ? `u-${id}` : null, name, avatarIcon: null, active })

describe('alreadyHere', () => {
  it('returns an empty Map when entries or byKey are empty', () => {
    expect(alreadyHere([], emptyHere()).size).toBe(0)
    expect(alreadyHere([billEntry()], emptyHere()).size).toBe(0)
  })

  it('recognises bills and payments present in here.byKey and leaves hand-added lookalikes out', () => {
    const existingBill = { title: 'Pizza at Corner', note: 'imported', at: '2026-05-10', payer: 'm-mara', total: 3000 }
    const existingPay = { from: 'm-theo', to: 'm-mara', amount: 1500, at: '2026-05-12' }
    const handAdded = { title: 'Train tickets', note: '', at: '2026-05-14', payer: 'm-mara', total: 2200 }

    const b1 = billEntry({ key: 'k-known-bill' })
    const p1 = paymentEntry({ key: 'k-known-pay' })
    const b2 = billEntry({ key: 'k-hand-lookalike', day: '2026-05-14', title: 'Train tickets', cost: 2200 })

    const here = emptyHere({
      byKey: new Map([
        ['k-known-bill', existingBill],
        ['k-known-pay', existingPay],
      ]),
      bills: [existingBill, handAdded],
      payments: [existingPay],
    })

    const found = alreadyHere([b1, p1, b2], here)
    expect(found.size).toBe(2)
    expect(found.get('k-known-bill')).toBe(existingBill)
    expect(found.get('k-known-pay')).toBe(existingPay)
    expect(found.has('k-hand-lookalike')).toBe(false)
  })
})

describe('whoIsWho', () => {
  it('returns empty object for no people and null for unmatched names', () => {
    expect(whoIsWho([], [member('m1', 'Mara')], new Map(), [])).toEqual({})
    expect(whoIsWho(['Ghost'], [member('m1', 'Mara')], new Map(), [])).toEqual({ Ghost: null })
  })

  it('matches exact name ignoring case, accents, and emojis', () => {
    const members = [member('m1', 'Elena'), member('m2', 'Marco Rossi')]
    const out = whoIsWho(['Élena 🍕', 'marco rossi'], members, new Map(), [])
    expect(out).toEqual({ 'Élena 🍕': 'm1', 'marco rossi': 'm2' })
  })

  it('matches first name and initial ("Luca B." -> "Luca" or "Luca Bianchi", not "Luca Rossi")', () => {
    expect(whoIsWho(['Luca B.'], [member('m1', 'Luca')], new Map(), [])).toEqual({ 'Luca B.': 'm1' })
    expect(whoIsWho(['Luca B.'], [member('m1', 'Luca Bianchi')], new Map(), [])).toEqual({ 'Luca B.': 'm1' })
    expect(whoIsWho(['Luca B.'], [member('m1', 'Luca Rossi')], new Map(), [])).toEqual({ 'Luca B.': null })
    expect(whoIsWho(['Luca B.'], [member('m1', 'Luca Bianchi'), member('m2', 'Luca Rossi')], new Map(), [])).toEqual({
      'Luca B.': 'm1',
    })
  })

  it('matches short forms ("Ale" -> "Alessandro")', () => {
    expect(whoIsWho(['Ale'], [member('m1', 'Alessandro')], new Map(), [])).toEqual({ Ale: 'm1' })
  })

  it('leaves ambiguous one-to-many and many-to-one matches unassigned (null)', () => {
    const twoLucas = [member('m1', 'Luca Bianchi'), member('m2', 'Luca Rossi')]
    expect(whoIsWho(['Luca'], twoLucas, new Map(), [])).toEqual({ Luca: null })

    const oneAle = [member('m1', 'Alessandro')]
    expect(whoIsWho(['Ale', 'Aless'], oneAle, new Map(), [])).toEqual({ Ale: null, Aless: null })
  })

  it('uses who had the name on entries already here before falling back to text matching', () => {
    const members = [
      member('m-old', 'Completely Different Name'),
      member('m-theo-old', 'Another Person'),
      member('m-lookalike', 'Mara'),
    ]
    const b1 = billEntry({ key: 'k-b1', payer: 'Mara' })
    const p1 = paymentEntry({ key: 'k-p1', payer: 'Theo', receiver: 'Mara' })
    const found = new Map([
      ['k-b1', { title: 'Pizza at Corner', at: '2026-05-10', payer: 'm-old', total: 3000 }],
      ['k-p1', { from: 'm-theo-old', to: 'm-old', amount: 1500, at: '2026-05-12' }],
    ])

    const out = whoIsWho(['Mara', 'Theo'], members, found, [b1, p1])
    expect(out.Mara).toBe('m-old')
    expect(out.Theo).toBe('m-theo-old')
  })

  it('can match members who have left (active: false)', () => {
    const members = [member('m-left', 'Nisha', false)]
    expect(whoIsWho(['Nisha'], members, new Map(), [])).toEqual({ Nisha: 'm-left' })
  })
})

describe('maybeTwice', () => {
  const ids = { Mara: 'm-mara', Theo: 'm-theo', Nisha: 'm-nisha' }

  it('matches a hand-added bill with same total (±1 cent), same payer, within 7 days, and a shared 3+ letter word', () => {
    const entry = billEntry({ key: 'k1', day: '2026-05-10', title: 'Dinner: Pizza!', cost: 3000, payer: 'Mara' })
    const billExact = { title: 'pizza night', note: '', at: '2026-05-17', payer: 'm-mara', total: 3001 }
    const out = maybeTwice([entry], ids, emptyHere({ bills: [billExact] }), new Map())
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ entry, bill: billExact })

    const billBefore = { title: 'PIZZA', note: '', at: '2026-05-03', payer: 'm-mara', total: 2999 }
    const outBefore = maybeTwice([entry], ids, emptyHere({ bills: [billBefore] }), new Map())
    expect(outBefore).toHaveLength(1)
    expect(outBefore[0]).toMatchObject({ entry, bill: billBefore })
  })

  it('does not match a bill that is 8 days apart, 2 cents off, has a different payer, or only shares short words', () => {
    const entry = billEntry({ key: 'k1', day: '2026-05-10', title: 'At TV bar', cost: 3000, payer: 'Mara' })
    const cases = [
      { title: 'At TV bar', at: '2026-05-18', payer: 'm-mara', total: 3000 }, // 8 days apart
      { title: 'At TV bar', at: '2026-05-02', payer: 'm-mara', total: 3000 }, // 8 days before
      { title: 'At TV bar', at: '2026-05-10', payer: 'm-mara', total: 3002 }, // 2 cents high
      { title: 'At TV bar', at: '2026-05-10', payer: 'm-mara', total: 2998 }, // 2 cents low
      { title: 'At TV bar', at: '2026-05-10', payer: 'm-theo', total: 3000 }, // wrong payer
      { title: 'At TV cinema', at: '2026-05-10', payer: 'm-mara', total: 3000 }, // "At" (2) and "TV" (2) only; "bar" vs "cinema"
    ]
    for (const bill of cases) {
      expect(maybeTwice([entry], ids, emptyHere({ bills: [bill] }), new Map())).toEqual([])
    }
  })

  it('matches a bill with no payer (multi-payer / null payer) when total, date and title match', () => {
    const entry = billEntry({ key: 'k1', day: '2026-05-10', title: 'Supermarket run', cost: 4500, payer: 'Mara' })
    const billNoPayer = { title: 'Weekly supermarket', note: '', at: '2026-05-11', payer: null, total: 4500 }
    const out = maybeTwice([entry], ids, emptyHere({ bills: [billNoPayer] }), new Map())
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ entry, bill: billNoPayer })
  })

  it('matches a payment with same two people in the same direction, same amount, within 7 days', () => {
    const entry = paymentEntry({ key: 'kp1', day: '2026-05-12', cost: 1500, payer: 'Theo', receiver: 'Mara' })
    const match = { from: 'm-theo', to: 'm-mara', amount: 1500, at: '2026-05-19' }
    const out = maybeTwice([entry], ids, emptyHere({ payments: [match] }), new Map())
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ entry, payment: match })

    const nonMatches = [
      { from: 'm-mara', to: 'm-theo', amount: 1500, at: '2026-05-12' }, // reversed direction
      { from: 'm-theo', to: 'm-mara', amount: 1500, at: '2026-05-20' }, // 8 days apart
      { from: 'm-nisha', to: 'm-mara', amount: 1500, at: '2026-05-12' }, // wrong sender
      { from: 'm-theo', to: 'm-nisha', amount: 1500, at: '2026-05-12' }, // wrong receiver
      { from: 'm-theo', to: 'm-mara', amount: 1600, at: '2026-05-12' }, // different amount
    ]
    for (const payment of nonMatches) {
      expect(maybeTwice([entry], ids, emptyHere({ payments: [payment] }), new Map())).toEqual([])
    }
  })

  it('skips entries already in found and handles unclear or unresolved entries safely', () => {
    const b1 = billEntry({ key: 'k-already' })
    const p1 = paymentEntry({ key: 'kp-unmatched' })
    const unclear = billEntry({ key: 'k-unclear', kind: 'unclear', payer: undefined, shares: undefined })
    const here = emptyHere({
      bills: [
        { title: 'Pizza at Corner', note: '', at: '2026-05-10', payer: 'm-mara', total: 3000 },
      ],
      payments: [{ from: 'm-theo', to: 'm-mara', amount: 1500, at: '2026-05-12' }],
    })
    const found = new Map([['k-already', here.bills[0]]])
    const out = maybeTwice([b1, p1, unclear], { Mara: 'm-mara', Theo: null }, here, found)
    expect(out).toEqual([])
  })

  it('never matches a bill against a payment or vice versa', () => {
    const b1 = billEntry({ key: 'k-b', title: 'Theo paid Mara', cost: 1500, day: '2026-05-12' })
    const p1 = paymentEntry({ key: 'k-p', cost: 3000, day: '2026-05-10' })
    const here = emptyHere({
      bills: [{ title: 'Theo paid Mara', note: '', at: '2026-05-10', payer: 'm-theo', total: 3000 }],
      payments: [{ from: 'm-mara', to: 'm-theo', amount: 1500, at: '2026-05-12' }],
    })
    expect(maybeTwice([b1, p1], ids, here, new Map())).toEqual([])
  })
})
