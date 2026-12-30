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

const members = [
  { id: 'me', active: true },
  { id: 'bob', active: true },
  { id: 'carol', active: true },
  { id: 'dave', active: false },
]
const sides = (settlement) => defaultPaymentSides({ settlement, members, myParticipantId: 'me' })

describe('defaultPaymentSides', () => {
  it('waits for the balances, and for knowing who you are', () => {
    expect(sides(null)).toEqual({ from: '', to: '' })
    expect(defaultPaymentSides({ settlement: [], members, myParticipantId: undefined })).toEqual({ from: '', to: '' })
  })

  it('starts on you when nobody owes anything', () => {
    expect(sides([])).toEqual({ from: 'me', to: '' })
  })

  it('leaves the other side open with more than one candidate, or one who has left', () => {
    expect(sides([{ from: 'me', to: 'bob', amount: 1 }, { from: 'me', to: 'carol', amount: 2 }])).toEqual({ from: 'me', to: '' })
    expect(sides([{ from: 'bob', to: 'me', amount: 1 }, { from: 'carol', to: 'me', amount: 2 }])).toEqual({ from: '', to: 'me' })
    expect(sides([{ from: 'me', to: 'dave', amount: 1 }])).toEqual({ from: 'me', to: '' })
  })
})

describe('debtBetween', () => {
  it('only counts the direction asked for', () => {
    const settlement = [{ from: 'me', to: 'bob', amount: 4 }]
    expect(debtBetween(settlement, 'me', 'bob')).toBe(4)
    expect(debtBetween(settlement, 'bob', 'me')).toBeNull()
    expect(debtBetween(null, 'me', 'bob')).toBeNull()
  })
})

describe('who paid whom', () => {
  const named = [{ id: 'me', name: 'Alex' }, { id: 'marta', name: 'Marta' }, { id: 'bob', name: 'Bob' }]
  const say = (from, to, myParticipantId = 'me') => describeSides({ from, to, members: named, myParticipantId })

  it('is said from your side when you are in it', () => {
    expect(say('marta', 'me')).toBe('Marta paid you')
    expect(say('me', 'bob')).toBe('You paid Bob')
    expect(say('marta', 'bob')).toBe('Marta paid Bob')
  })

  it('is still said without knowing who you are, or who they were', () => {
    expect(say('me', 'bob', null)).toBe('Alex paid Bob')
    expect(say('gone', 'bob')).toBe('Someone paid Bob')
  })

  it('makes a sentence with the amount', () => {
    const format = (amount) => `€${amount.toFixed(2)}`
    expect(describePayment({ from: 'marta', to: 'me', members: named, myParticipantId: 'me', amount: 18.2, format })).toBe('Marta paid you €18.20.')
  })
})

const DEBTS = [
  { from: 'bob', to: 'me', amount: 10.1 },
  { from: 'carol', to: 'me', amount: 20.2 },
  { from: 'carol', to: 'bob', amount: 0.3 },
  { from: 'dave', to: 'me', amount: 5 },
]

describe('paymentCandidates', () => {
  const people = members.filter((m) => m.active)
  const asked = (from, to) => paymentCandidates({ settlement: DEBTS, people, from, to }).map((d) => `${d.from}>${d.to}`)

  it('offers the real debts that fill the empty side, biggest first', () => {
    expect(asked('', 'me')).toEqual(['carol>me', 'bob>me'])
    expect(asked('carol', '')).toEqual(['carol>me', 'carol>bob'])
  })

  it('offers nothing with both sides chosen, neither, or no balances', () => {
    expect(asked('bob', 'me')).toEqual([])
    expect(asked('', '')).toEqual([])
    expect(paymentCandidates({ settlement: null, people, from: 'bob', to: '' })).toEqual([])
  })
})

describe('balancesFromDebts', () => {
  it('adds up each person’s debts to the cent', () => {
    expect(balancesFromDebts(DEBTS)).toEqual({ me: 35.3, bob: -9.8, carol: -20.5, dave: -5 })
    expect(balancesFromDebts(null)).toBeNull()
    expect(balanceAfter(-20.5, 0.3)).toBe(-20.2)
  })
})

describe('what the person paying is left with', () => {
  const format = (n) => `€${n.toFixed(2)}`
  const luca = (balance, amount) => paymentNote({ balance, amount, name: 'Luca', isMe: false, format })
  const me = (balance, amount) => paymentNote({ balance, amount, name: 'Alice', isMe: true, format }).text

  it('says nothing until the balances are known', () => {
    expect(luca(null, 20)).toBeNull()
  })

  it('says where they stand before there’s an amount', () => {
    expect(luca(-44.15, NaN).text).toBe('Luca owes €44.15 in total')
    expect(luca(12, 0).text).toBe('Luca is owed €12.00')
    expect(luca(0, 0).text).toBe('Luca is even')
    expect(me(-5, 0)).toBe('You owe €5.00 in total')
    expect(me(0, 0)).toBe('You are even')
  })

  it('then what’s left after it', () => {
    expect(luca(-44.15, 20)).toEqual({ text: 'After this Luca will still owe €24.15', even: false })
    expect(luca(-44.15, 44.15)).toEqual({ text: 'After this Luca is even', even: true })
    expect(luca(-0.3, 0.1).text).toBe('After this Luca will still owe €0.20')
    expect(luca(0, 7).text).toBe('After this Luca will be owed €7.00')
    expect(me(-5, 5)).toBe("After this you're even")
    expect(me(-5, 8)).toBe("After this you'll be owed €3.00")
  })

  it('has the same words for the slip', () => {
    expect(standing(-1, { name: 'Luca' })).toBe('Luca owes')
    expect(standing(-1, { name: 'Luca', later: true })).toBe('Luca will owe')
    expect(standing(2, { isMe: true })).toBe('You are owed')
    expect(standing(0, { isMe: true, later: true })).toBe('You will be even')
  })
})
