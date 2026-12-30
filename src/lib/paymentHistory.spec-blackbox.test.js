import { describe, expect, it } from 'vitest'
import {
  isBetween,
  monthsShowing,
  paymentsByMonth,
  paymentTotals,
  recordedText,
  withLeaving,
} from './paymentHistory'

const now = new Date()
const THIS_YEAR = now.getFullYear()
const LAST_YEAR = THIS_YEAR - 1

function makePayment(id, from, to, amount, year, month, day = 15, hour = 9, minute = 15, createdBy = 'u-luca') {
  const mm = String(month).padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  const hh = String(hour).padStart(2, '0')
  const min = String(minute).padStart(2, '0')
  return {
    id,
    from_member: from,
    to_member: to,
    amount,
    created_by: createdBy,
    created_at: `${year}-${mm}-${dd}T${hh}:${min}:00.000Z`,
  }
}

const MEMBERS = [
  { id: 'me', userId: 'u-me', name: 'Elena', active: true, avatarIcon: null },
  { id: 'luca', userId: 'u-luca', name: 'Luca', active: true, avatarIcon: null },
  { id: 'marta', userId: 'u-marta', name: 'Marta', active: true, avatarIcon: null },
  { id: 'paolo', userId: 'u-paolo', name: 'Paolo', active: false, avatarIcon: null },
]

describe('isBetween', () => {
  it('matches when the person is either payer or recipient', () => {
    const p = makePayment('p1', 'luca', 'marta', 10, THIS_YEAR, 5)
    expect(isBetween(p, 'luca')).toBe(true)
    expect(isBetween(p, 'marta')).toBe(true)
    expect(isBetween(p, 'me')).toBe(false)
  })
})

describe('paymentTotals (brief points 22, 26, 30)', () => {
  it('sums what you received and paid, ignoring payments between others', () => {
    const list = [
      makePayment('p1', 'luca', 'me', 20.1, THIS_YEAR, 5),
      makePayment('p2', 'marta', 'me', '10.20', THIS_YEAR, 5),
      makePayment('p3', 'me', 'luca', 12.5, THIS_YEAR, 5),
      makePayment('p4', 'luca', 'marta', 99, THIS_YEAR, 5),
    ]
    const totals = paymentTotals(list, 'me')
    expect(totals.received).toBeCloseTo(30.3, 2)
    expect(totals.paid).toBeCloseTo(12.5, 2)
  })

  it('returns zeroes for empty payments or unknown me', () => {
    expect(paymentTotals([], 'me')).toEqual({ received: 0, paid: 0 })
    expect(paymentTotals([makePayment('p1', 'luca', 'me', 20, THIS_YEAR, 5)], null)).toEqual({
      received: 0,
      paid: 0,
    })
  })
})

describe('paymentsByMonth (brief point 28)', () => {
  it('groups newest-first payments into month buckets and labels past years with the year', () => {
    const list = [
      makePayment('p1', 'luca', 'me', 10, THIS_YEAR, 10, 20),
      makePayment('p2', 'me', 'marta', 5, THIS_YEAR, 10, 5),
      makePayment('p3', 'luca', 'me', 15, THIS_YEAR, 9, 12),
      makePayment('p4', 'marta', 'me', 25, LAST_YEAR, 10, 12),
    ]
    const months = paymentsByMonth(list)
    expect(months).toHaveLength(3)
    expect(months.map((m) => m.payments.map((p) => p.id))).toEqual([['p1', 'p2'], ['p3'], ['p4']])
    expect(months[0].key).not.toBe(months[2].key)

    const currentMonthLabel = new Date(list[0].created_at).toLocaleDateString(undefined, { month: 'long' })
    const lastYearLabel = new Date(list[3].created_at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    expect(months[0].label).toBe(currentMonthLabel)
    expect(months[2].label).toBe(lastYearLabel)
  })

  it('returns an empty array for no payments', () => {
    expect(paymentsByMonth([])).toEqual([])
  })
})

describe('monthsShowing (brief points 26 & 31)', () => {
  const mkMonth = (key, payments) => ({ key, label: key, payments })
  const makeBatch = (prefix, count, from = 'luca', to = 'me') =>
    Array.from({ length: count }, (_, i) => makePayment(`${prefix}-${i}`, from, to, 1, THIS_YEAR, 5))

  it('returns whole months needed to show at least count payments', () => {
    const months = [
      mkMonth('m1', makeBatch('a', 12)),
      mkMonth('m2', makeBatch('b', 10)),
      mkMonth('m3', makeBatch('c', 5)),
    ]
    expect(monthsShowing(months, 20).map((m) => m.key)).toEqual(['m1', 'm2'])
    expect(monthsShowing(months, 23).map((m) => m.key)).toEqual(['m1', 'm2', 'm3'])
    expect(monthsShowing(months, 10).map((m) => m.key)).toEqual(['m1'])
  })

  it('counts only matching payments when a filter predicate is given', () => {
    const months = [
      mkMonth('m1', [...makeBatch('a', 2, 'luca', 'me'), ...makeBatch('a2', 18, 'marta', 'me')]),
      mkMonth('m2', makeBatch('b', 10, 'luca', 'me')),
      mkMonth('m3', makeBatch('c', 10, 'luca', 'me')),
    ]
    expect(monthsShowing(months, 20, (p) => isBetween(p, 'luca')).map((m) => m.key)).toEqual(['m1', 'm2', 'm3'])
    expect(monthsShowing(months, 5, (p) => isBetween(p, 'luca')).map((m) => m.key)).toEqual(['m1', 'm2'])
  })

  it('handles an empty list', () => {
    expect(monthsShowing([], 20)).toEqual([])
  })
})

describe('recordedText (brief point 23)', () => {
  it('credits Luca, you, or omits the name when the recorder left the group', () => {
    const pLuca = makePayment('p1', 'luca', 'me', 10, THIS_YEAR, 6, 18, 9, 15, 'u-luca')
    const pMe = makePayment('p2', 'me', 'marta', 10, THIS_YEAR, 6, 18, 9, 15, 'u-me')
    const pGone = makePayment('p3', 'marta', 'me', 10, THIS_YEAR, 6, 18, 9, 15, 'u-unknown')
    const pNone = makePayment('p4', 'marta', 'me', 10, THIS_YEAR, 6, 18, 9, 15, null)

    const d = new Date(pLuca.created_at)
    const datePart = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    const timePart = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

    expect(recordedText(pLuca, MEMBERS, 'u-me')).toBe(`Recorded by Luca, ${datePart} at ${timePart}`)
    expect(recordedText(pMe, MEMBERS, 'u-me')).toBe(`Recorded by you, ${datePart} at ${timePart}`)
    expect(recordedText(pGone, MEMBERS, 'u-me')).toBe(`Recorded, ${datePart} at ${timePart}`)
    expect(recordedText(pNone, MEMBERS, 'u-me')).toBe(`Recorded, ${datePart} at ${timePart}`)
  })
})

describe('withLeaving (brief point 24)', () => {
  it('returns the list unchanged when nothing is leaving', () => {
    const p1 = makePayment('p1', 'luca', 'me', 10, THIS_YEAR, 6, 18)
    expect(withLeaving([p1], null)).toEqual([p1])
  })

  it('keeps a removed payment in chronological newest-first position without duplicating it', () => {
    const newest = makePayment('p1', 'luca', 'me', 10, THIS_YEAR, 6, 20)
    const middle = makePayment('p2', 'marta', 'me', 15, THIS_YEAR, 6, 15)
    const oldest = makePayment('p3', 'me', 'luca', 5, THIS_YEAR, 6, 10)

    expect(withLeaving([newest, oldest], middle).map((p) => p.id)).toEqual(['p1', 'p2', 'p3'])
    expect(withLeaving([newest, middle, oldest], middle).map((p) => p.id)).toEqual(['p1', 'p2', 'p3'])
    expect(withLeaving([], middle).map((p) => p.id)).toEqual(['p2'])
  })
})
