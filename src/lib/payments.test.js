import { describe, expect, it } from 'vitest'
import { debtBetween, defaultPaymentSides } from './payments'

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
