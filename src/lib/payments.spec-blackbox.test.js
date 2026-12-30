import { describe, expect, it } from 'vitest'
import {
  balanceAfter,
  balancesFromDebts,
  debtBetween,
  defaultPaymentSides,
  describePayment,
  describeSides,
  paymentCandidates,
  paymentNote,
  standing,
} from './payments'

const format = (amount) => `€${Number(amount).toFixed(2)}`

const MEMBERS = [
  { id: 'me', userId: 'u-me', name: 'Elena', active: true, avatarIcon: null },
  { id: 'luca', userId: 'u-luca', name: 'Luca', active: true, avatarIcon: null },
  { id: 'marta', userId: 'u-marta', name: 'Marta', active: true, avatarIcon: null },
  { id: 'sofia', userId: 'u-sofia', name: 'Sofia', active: true, avatarIcon: null },
  { id: 'paolo', userId: 'u-paolo', name: 'Paolo', active: false, avatarIcon: null },
]

describe('defaultPaymentSides (brief point 1)', () => {
  const sides = (settlement, ...rest) => {
    const myParticipantId = rest.length > 0 ? rest[0] : 'me'
    return defaultPaymentSides({ settlement, members: MEMBERS, myParticipantId })
  }

  it('returns empty sides while balances or identity are unknown', () => {
    expect(sides(null)).toEqual({ from: '', to: '' })
    expect(sides([], undefined)).toEqual({ from: '', to: '' })
    expect(sides([], null)).toEqual({ from: '', to: '' })
  })

  it('suggests you paying the single active person you owe', () => {
    expect(sides([{ from: 'me', to: 'luca', amount: 44.15 }])).toEqual({ from: 'me', to: 'luca' })
  })

  it('suggests the single active person who owes you paying you when you owe nobody', () => {
    expect(sides([{ from: 'luca', to: 'me', amount: 25 }])).toEqual({ from: 'luca', to: 'me' })
  })

  it('fills only your side when several people are involved', () => {
    expect(
      sides([
        { from: 'me', to: 'marta', amount: 10 },
        { from: 'me', to: 'sofia', amount: 5 },
      ])
    ).toEqual({ from: 'me', to: '' })

    expect(
      sides([
        { from: 'luca', to: 'me', amount: 12 },
        { from: 'marta', to: 'me', amount: 8 },
      ])
    ).toEqual({ from: '', to: 'me' })
  })

  it('defaults to you paying with an empty recipient when nobody owes anything', () => {
    expect(sides([])).toEqual({ from: 'me', to: '' })
    expect(sides([{ from: 'luca', to: 'marta', amount: 10 }])).toEqual({ from: 'me', to: '' })
  })

  it('never suggests someone who left the group', () => {
    expect(sides([{ from: 'me', to: 'paolo', amount: 15 }])).toEqual({ from: 'me', to: '' })
    expect(sides([{ from: 'paolo', to: 'me', amount: 15 }])).toEqual({ from: 'me', to: '' })
    expect(
      sides([
        { from: 'me', to: 'paolo', amount: 15 },
        { from: 'me', to: 'luca', amount: 10 },
      ])
    ).toEqual({ from: 'me', to: 'luca' })
  })
})

describe('debtBetween (brief point 5)', () => {
  it('returns the debt in the exact direction asked, or null', () => {
    const settlement = [{ from: 'luca', to: 'me', amount: 44.15 }]
    expect(debtBetween(settlement, 'luca', 'me')).toBe(44.15)
    expect(debtBetween(settlement, 'me', 'luca')).toBeNull()
    expect(debtBetween(null, 'luca', 'me')).toBeNull()
    expect(debtBetween(settlement, '', 'me')).toBeNull()
  })
})

describe('paymentCandidates (brief point 3)', () => {
  const activePeople = MEMBERS.filter((m) => m.active)
  const settlement = [
    { from: 'luca', to: 'me', amount: 12 },
    { from: 'marta', to: 'me', amount: 44.15 },
    { from: 'sofia', to: 'me', amount: 25 },
    { from: 'paolo', to: 'me', amount: 99 },
    { from: 'me', to: 'marta', amount: 7 },
    { from: 'sofia', to: 'luca', amount: 30 },
  ]

  it('returns up to three real debts filling the empty side, biggest first', () => {
    const withMore = [
      ...settlement,
      { from: 'extra', to: 'me', amount: 60 },
    ]
    const people = [...activePeople, { id: 'extra', userId: 'u-x', name: 'Matteo', active: true, avatarIcon: null }]
    const list = paymentCandidates({ settlement: withMore, people, from: '', to: 'me' })
    expect(list).toHaveLength(3)
    expect(list.map((d) => [d.from, d.to, d.amount])).toEqual([
      ['extra', 'me', 60],
      ['marta', 'me', 44.15],
      ['sofia', 'me', 25],
    ])
  })

  it('excludes people not in the given people list (e.g. departed)', () => {
    const list = paymentCandidates({ settlement, people: activePeople, from: '', to: 'me' })
    expect(list.map((d) => d.from)).toEqual(['marta', 'sofia', 'luca'])
  })

  it('filters by payer when recipient is empty', () => {
    const multi = [
      { from: 'me', to: 'marta', amount: 10 },
      { from: 'me', to: 'sofia', amount: 5 },
      { from: 'luca', to: 'marta', amount: 40 },
    ]
    const list = paymentCandidates({ settlement: multi, people: activePeople, from: 'me', to: '' })
    expect(list.map((d) => [d.from, d.to, d.amount])).toEqual([
      ['me', 'marta', 10],
      ['me', 'sofia', 5],
    ])
  })

  it('returns no candidates when both sides are empty, both are filled, or settlement is unknown', () => {
    expect(paymentCandidates({ settlement, people: activePeople, from: '', to: '' })).toEqual([])
    expect(paymentCandidates({ settlement, people: activePeople, from: 'luca', to: 'me' })).toEqual([])
    expect(paymentCandidates({ settlement: null, people: activePeople, from: '', to: 'me' })).toEqual([])
  })
})

describe('balancesFromDebts (brief points 4 & 12)', () => {
  it('returns null before settlement is known', () => {
    expect(balancesFromDebts(null)).toBeNull()
  })

  it('computes net negative balances for debtors and omits people with no debts', () => {
    const balances = balancesFromDebts([
      { from: 'me', to: 'marta', amount: 10 },
      { from: 'me', to: 'sofia', amount: 5 },
    ])
    expect(balances).toEqual({ me: -15, marta: 10, sofia: 5 })
    expect('luca' in balances).toBe(false)
    expect(balancesFromDebts([])).toEqual({})
  })

  it('keeps cent precision when summing fractional amounts', () => {
    const balances = balancesFromDebts([
      { from: 'luca', to: 'marta', amount: 0.1 },
      { from: 'luca', to: 'sofia', amount: 0.2 },
    ])
    expect(balances.luca).toBeCloseTo(-0.3, 2)
    expect(balances.marta).toBeCloseTo(0.1, 2)
    expect(balances.sofia).toBeCloseTo(0.2, 2)
  })
})

describe('balanceAfter (brief point 4 & edge cases)', () => {
  it('adds the payment amount to the payer balance', () => {
    expect(balanceAfter(-44.15, 20)).toBeCloseTo(-24.15, 2)
    expect(balanceAfter(-44.15, 50)).toBeCloseTo(5.85, 2)
    expect(balanceAfter(-15, 5)).toBeCloseTo(-10, 2)
    expect(balanceAfter(-20, 20)).toBeCloseTo(0, 2)
    expect(balanceAfter(10, 5)).toBeCloseTo(15, 2)
  })
})

describe('standing (brief points 4 & 12)', () => {
  it('returns distinct descriptions for owe, owed, and even, for me vs others and now vs later', () => {
    const oweMe = standing(-44.15, { name: 'Elena', isMe: true, later: false })
    const oweOther = standing(-44.15, { name: 'Luca', isMe: false, later: false })
    const owedMe = standing(62.35, { name: 'Elena', isMe: true, later: false })
    const evenOther = standing(0, { name: 'Marta', isMe: false, later: false })
    const laterEvenMe = standing(0, { name: 'Elena', isMe: true, later: true })
    const laterOweLuca = standing(-24.15, { name: 'Luca', isMe: false, later: true })

    expect(oweMe).toBeTruthy()
    expect(oweOther).toBeTruthy()
    expect(owedMe).toBeTruthy()
    expect(evenOther).toBeTruthy()
    expect(laterEvenMe).toBeTruthy()
    expect(laterOweLuca).toBeTruthy()
    expect(oweMe).not.toEqual(owedMe)
    expect(oweMe).not.toEqual(oweOther)
    expect(evenOther).not.toEqual(laterEvenMe)
  })
})

describe('paymentNote (brief point 4 & edge cases)', () => {
  it('returns null when balances are unknown', () => {
    expect(paymentNote({ balance: null, amount: 20, name: 'Luca', isMe: false, format })).toBeNull()
  })

  it('describes overall group standing before an amount is entered', () => {
    expect(paymentNote({ balance: -44.15, amount: 0, name: 'Elena', isMe: true, format })).toEqual({
      text: 'You owe €44.15 in total',
      even: false,
    })
    expect(paymentNote({ balance: -44.15, amount: null, name: 'Luca', isMe: false, format })).toEqual({
      text: 'Luca owes €44.15 in total',
      even: false,
    })
    expect(paymentNote({ balance: 62.35, amount: 0, name: 'Elena', isMe: true, format })).toEqual({
      text: 'You are owed €62.35',
      even: false,
    })
    expect(paymentNote({ balance: 0, amount: 0, name: 'Marta', isMe: false, format })).toEqual({
      text: 'Marta is even',
      even: true,
    })
  })

  it('describes overall group standing after the payment, including overpayment and multi-debt', () => {
    expect(paymentNote({ balance: -44.15, amount: 20, name: 'Elena', isMe: true, format })).toEqual({
      text: "After this you'll still owe €24.15",
      even: false,
    })
    expect(paymentNote({ balance: -44.15, amount: 20, name: 'Luca', isMe: false, format })).toEqual({
      text: 'After this Luca will still owe €24.15',
      even: false,
    })
    expect(paymentNote({ balance: -44.15, amount: 50, name: 'Luca', isMe: false, format })).toEqual({
      text: 'After this Luca will be owed €5.85',
      even: false,
    })
    expect(paymentNote({ balance: -15, amount: 5, name: 'Elena', isMe: true, format })).toEqual({
      text: "After this you'll still owe €10.00",
      even: false,
    })
    expect(paymentNote({ balance: -5, amount: 10, name: 'Elena', isMe: true, format })).toEqual({
      text: "After this you'll be owed €5.00",
      even: false,
    })
    expect(paymentNote({ balance: -20, amount: 20, name: 'Elena', isMe: true, format })).toEqual({
      text: "After this you're even",
      even: true,
    })
    expect(paymentNote({ balance: -20, amount: 20, name: 'Luca', isMe: false, format })).toEqual({
      text: 'After this Luca is even',
      even: true,
    })
  })
})

describe('describeSides & describePayment', () => {
  it('names sides from your perspective when you are involved', () => {
    expect(describeSides({ from: 'luca', to: 'me', members: MEMBERS, myParticipantId: 'me' })).toBe('Luca paid you')
    expect(describeSides({ from: 'me', to: 'marta', members: MEMBERS, myParticipantId: 'me' })).toBe('You paid Marta')
    expect(describeSides({ from: 'luca', to: 'marta', members: MEMBERS, myParticipantId: 'me' })).toBe('Luca paid Marta')
    expect(describeSides({ from: 'me', to: 'marta', members: MEMBERS, myParticipantId: null })).toBe('Elena paid Marta')
    expect(describeSides({ from: 'gone', to: 'marta', members: MEMBERS, myParticipantId: 'me' })).toBe('Someone paid Marta')
  })

  it('keeps the name of a member who left', () => {
    expect(describeSides({ from: 'paolo', to: 'me', members: MEMBERS, myParticipantId: 'me' })).toBe('Paolo paid you')
  })

  it('formats the full confirmation sentence with amount', () => {
    expect(
      describePayment({ from: 'luca', to: 'me', amount: 20, members: MEMBERS, myParticipantId: 'me', format })
    ).toBe('Luca paid you €20.00.')
  })
})
