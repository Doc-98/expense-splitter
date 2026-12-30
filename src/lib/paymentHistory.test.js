import { describe, expect, it } from 'vitest'
import { dayOf, monthOf, monthsShowing, paymentsByMonth, paymentTotals, recordedText, withLeaving } from './paymentHistory'

const pay = (id, from, to, amount, day) => ({
  id,
  from_member: from,
  to_member: to,
  amount,
  created_at: new Date(`${day}T09:15:00`).toISOString(),
})
const PAYMENTS = [
  pay('p1', 'luca', 'me', '10.10', '2026-12-18'),
  pay('p2', 'me', 'sofia', '25.50', '2026-12-14'),
  pay('p3', 'luca', 'marta', '15.00', '2026-12-02'),
  pay('p4', 'marta', 'me', '0.20', '2026-10-30'),
  pay('p5', 'me', 'marta', '34.20', '2025-10-12'),
]

describe('paymentTotals', () => {
  it('adds up only yours, to the cent', () => {
    expect(paymentTotals(PAYMENTS, 'me')).toEqual({ received: 10.3, paid: 59.7 })
    expect(paymentTotals([], 'me')).toEqual({ received: 0, paid: 0 })
  })
})

describe('paymentsByMonth and monthsShowing', () => {
  const months = paymentsByMonth(PAYMENTS)

  it('has an entry per month, newest first', () => {
    expect(months.map((m) => m.payments.map((p) => p.id))).toEqual([['p1', 'p2', 'p3'], ['p4'], ['p5']])
  })

  it('shows whole months until there are enough', () => {
    expect(monthsShowing(months, 1)).toHaveLength(1)
    expect(monthsShowing(months, 4)).toHaveLength(2)
    expect(monthsShowing(months, 99)).toHaveLength(3)
  })

  it('counts only the payments that match', () => {
    expect(monthsShowing(months, 2, (p) => p.from_member === 'marta' || p.to_member === 'marta')).toHaveLength(2)
  })
})

describe('dates', () => {
  const now = new Date('2026-12-30T12:00:00')
  it('adds the year only when it isn’t this one', () => {
    expect(dayOf(PAYMENTS[3], now)).not.toContain('2026')
    expect(dayOf(PAYMENTS[4], now)).toContain('2025')
    expect(monthOf(PAYMENTS[4], now)).toContain('2025')
  })
})

describe('recordedText', () => {
  const members = [{ id: 'luca', userId: 'user-luca', name: 'Luca' }]
  it('names whoever recorded it, when that’s known', () => {
    expect(recordedText({ ...PAYMENTS[0], created_by: 'user-luca' }, members, 'user-me')).toMatch(/^Recorded by Luca, .* at /)
    expect(recordedText({ ...PAYMENTS[0], created_by: 'user-me' }, members, 'user-me')).toMatch(/^Recorded by you, /)
    expect(recordedText({ ...PAYMENTS[0], created_by: null }, members, 'user-me')).toMatch(/^Recorded, /)
    expect(recordedText({ ...PAYMENTS[0], created_by: 'user-gone' }, members, 'user-me')).toMatch(/^Recorded, /)
  })
})

describe('withLeaving', () => {
  it('keeps a payment being undone where it was', () => {
    const rest = PAYMENTS.filter((p) => p.id !== 'p3')
    expect(withLeaving(rest, PAYMENTS[2]).map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5'])
    expect(withLeaving(PAYMENTS.slice(0, 4), PAYMENTS[4]).at(-1).id).toBe('p5')
    expect(withLeaving(PAYMENTS, PAYMENTS[2])).toBe(PAYMENTS)
    expect(withLeaving(PAYMENTS, null)).toBe(PAYMENTS)
  })

  it('keeps it between two of the same moment, which are listed by id', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => pay(id, 'luca', 'me', '1.00', '2026-12-18'))
    expect(withLeaving([a, c], b).map((p) => p.id)).toEqual(['a', 'b', 'c'])
  })
})
