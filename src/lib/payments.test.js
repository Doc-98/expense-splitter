import { describe, expect, it } from 'vitest'
import { debtBetween, defaultPaymentSides, describePayment, describeSides } from './payments'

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
