// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { balanceDirection, balancePhrase, formatMoney } from './currency'

describe('balanceDirection (motion-and-polish brief)', () => {
  it('returns "you\'re owed" for positive amounts at or above half a cent', () => {
    expect(balanceDirection(10)).toBe("you're owed")
    expect(balanceDirection(0.01)).toBe("you're owed")
    expect(balanceDirection(0.005)).toBe("you're owed")
  })

  it('returns "you owe" for negative amounts at or beyond minus half a cent', () => {
    expect(balanceDirection(-10)).toBe('you owe')
    expect(balanceDirection(-0.01)).toBe('you owe')
    expect(balanceDirection(-0.005)).toBe('you owe')
  })

  it('treats zero, -0, and amounts strictly under half a cent as "all even"', () => {
    expect(balanceDirection(0)).toBe('all even')
    expect(balanceDirection(-0)).toBe('all even')
    expect(balanceDirection(0.0049)).toBe('all even')
    expect(balanceDirection(-0.0049)).toBe('all even')
    expect(balanceDirection(0.001)).toBe('all even')
    expect(balanceDirection(-0.001)).toBe('all even')
  })
})

describe('balancePhrase (motion-and-polish brief)', () => {
  it('formats negative balances as "you owe <abs>" without a minus sign', () => {
    const fmt = (n) => formatMoney(n, 'EUR')
    expect(balancePhrase(-5, fmt)).toBe('you owe €5.00')
    expect(balancePhrase(-12.34, fmt)).toBe('you owe €12.34')
  })

  it('formats positive balances as "you\'re owed <abs>" without a plus sign', () => {
    const fmt = (n) => formatMoney(n, 'EUR')
    expect(balancePhrase(5, fmt)).toBe("you're owed €5.00")
    expect(balancePhrase(0.005, fmt)).toBe("you're owed €0.01")
  })

  it('returns just "all even" when under half a cent and passes absolute value when formatted', () => {
    const fmt = vi.fn((n) => `€${n.toFixed(2)}`)
    expect(balancePhrase(0, fmt)).toBe('all even')
    expect(balancePhrase(0.004, fmt)).toBe('all even')
    expect(balancePhrase(-0.004, fmt)).toBe('all even')
    expect(fmt).not.toHaveBeenCalled()

    expect(balancePhrase(-7.5, fmt)).toBe('you owe €7.50')
    expect(fmt).toHaveBeenCalledWith(7.5)
  })
})
