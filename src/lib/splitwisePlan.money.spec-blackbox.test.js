// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { alreadyHere, maybeTwice } from './splitwisePlan'

const entry = (overrides = {}) => ({
  key: 'k1',
  kind: 'bill',
  day: '2026-05-10',
  title: 'Debt',
  category: 'General',
  cost: 2500,
  net: { Alice: 2500, Bob: -2500 },
  payer: 'Alice',
  shares: { Bob: 2500 },
  ...overrides,
})

const IDS = { Alice: 'm-alice', Bob: 'm-bob', Carol: 'm-carol' }

describe('alreadyHere', () => {
  it('returns an empty Map when nothing matches', () => {
    const here = { byKey: new Map(), bills: [], payments: [] }
    expect(alreadyHere([entry()], here).size).toBe(0)
  })

  it('still recognises a line turned from a bill into a payment via byKey', () => {
    const turnedPayment = { from: 'm-alice', to: 'm-bob', amount: 2500, at: '2026-05-10T10:00:00Z' }
    const here = {
      byKey: new Map([['k-turned', turnedPayment]]),
      bills: [],
      payments: [turnedPayment],
    }
    const found = alreadyHere([entry({ key: 'k-turned' }), entry({ key: 'k-new', day: '2026-05-11' })], here)
    expect(found.has('k-turned')).toBe(true)
    expect(found.get('k-turned')).toBe(turnedPayment)
    expect(found.has('k-new')).toBe(false)
  })

  it('still recognises a line turned from a payment back into a bill via byKey', () => {
    const backBill = { title: 'Debt', note: '', at: '2026-05-10T10:00:00Z', payer: 'm-alice', total: 2500 }
    const here = {
      byKey: new Map([['k-back', backBill]]),
      bills: [backBill],
      payments: [],
    }
    const found = alreadyHere([entry({ key: 'k-back', kind: 'payment', receiver: 'Bob' })], here)
    expect(found.get('k-back')).toBe(backBill)
  })
})

describe('maybeTwice with money handed over', () => {
  const payHere = (overrides = {}) => ({
    from: 'm-alice',
    to: 'm-bob',
    amount: 2500,
    at: '2026-05-10T12:00:00Z',
    ...overrides,
  })

  it('matches a money-handed-over bill against a payment with the same people and amount (±1 cent)', () => {
    const existing = payHere({ amount: 2500, at: '2026-05-10T09:00:00Z' })
    const here = { byKey: new Map(), bills: [], payments: [existing] }
    const eExact = entry({ key: 'k-exact', day: '2026-05-10', cost: 2500, net: { Alice: 2500, Bob: -2500 }, shares: { Bob: 2500 } })
    const ePlus = entry({ key: 'k-plus', day: '2026-05-10', cost: 2501, net: { Alice: 2501, Bob: -2501 }, shares: { Bob: 2501 } })
    const eMinus = entry({ key: 'k-minus', day: '2026-05-10', cost: 2499, net: { Alice: 2499, Bob: -2499 }, shares: { Bob: 2499 } })

    expect(maybeTwice([eExact], IDS, here, new Map())).toEqual([{ entry: eExact, payment: existing }])
    expect(maybeTwice([ePlus], IDS, here, new Map())).toEqual([{ entry: ePlus, payment: existing }])
    expect(maybeTwice([eMinus], IDS, here, new Map())).toEqual([{ entry: eMinus, payment: existing }])
  })

  it('matches a money-handed-over bill up to 7 calendar days before or after the payment', () => {
    const existing = payHere({ amount: 2500, at: '2026-05-10T09:00:00Z' })
    const here = { byKey: new Map(), bills: [], payments: [existing] }
    const eBefore = entry({ key: 'k-before', day: '2026-05-03', cost: 2500 })
    const eAfter = entry({ key: 'k-after', day: '2026-05-17', cost: 2500 })

    expect(maybeTwice([eBefore], IDS, here, new Map())).toEqual([{ entry: eBefore, payment: existing }])
    expect(maybeTwice([eAfter], IDS, here, new Map())).toEqual([{ entry: eAfter, payment: existing }])
  })

  it('does not match when more than 1 cent off or more than 7 days apart', () => {
    const existing = payHere({ amount: 2500, at: '2026-05-10T12:00:00Z' })
    const here = { byKey: new Map(), bills: [], payments: [existing] }
    const twoCentsOff = entry({ key: 'k-2c', day: '2026-05-10', cost: 2498 })
    const eightDaysLater = entry({ key: 'k-8d', day: '2026-05-18', cost: 2500 })

    expect(maybeTwice([twoCentsOff, eightDaysLater], IDS, here, new Map())).toEqual([])
  })

  it('does not match a regular expense (not money handed over) against a payment', () => {
    const existing = payHere({ amount: 2500, at: '2026-05-10T12:00:00Z' })
    const here = { byKey: new Map(), bills: [], payments: [existing] }
    const dinner = entry({ key: 'k-dinner', title: 'Dinner', day: '2026-05-10', cost: 2500 })
    const airportTransfer = entry({ key: 'k-air', title: 'Airport transfer', day: '2026-05-10', cost: 2500 })

    expect(maybeTwice([dinner, airportTransfer], IDS, here, new Map())).toEqual([])
  })

  it('does not match a money-named bill whose payer also shares it', () => {
    const existing = payHere({ amount: 2500, at: '2026-05-10T12:00:00Z' })
    const here = { byKey: new Map(), bills: [], payments: [existing] }
    const sharedLoan = entry({
      key: 'k-shared',
      title: 'Loan',
      day: '2026-05-10',
      cost: 2500,
      net: { Alice: 1250, Bob: -1250 },
      payer: 'Alice',
      shares: { Alice: 1250, Bob: 1250 },
    })

    expect(maybeTwice([sharedLoan], IDS, here, new Map())).toEqual([])
  })

  it('does not flag an entry already recognised in found', () => {
    const existing = payHere({ amount: 2500, at: '2026-05-10T12:00:00Z' })
    const here = { byKey: new Map([['k-here', existing]]), bills: [], payments: [existing] }
    const e = entry({ key: 'k-here', day: '2026-05-10', cost: 2500 })

    expect(maybeTwice([e], IDS, here, new Map([['k-here', existing]]))).toEqual([])
  })

  it('does not match a payment going the other way', () => {
    const existing = payHere({ from: 'm-bob', to: 'm-alice', amount: 2500, at: '2026-05-10T12:00:00Z' })
    const here = { byKey: new Map(), bills: [], payments: [existing] }
    const e = entry({ key: 'k-rev', day: '2026-05-10', cost: 2500 })

    expect(maybeTwice([e], IDS, here, new Map())).toEqual([])
  })
})
