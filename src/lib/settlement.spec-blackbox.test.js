// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { simplifyDebts } from './settlement'

function applyTransfers(balances, transfers) {
  const remainingCents = {}
  for (const [id, amount] of Object.entries(balances)) {
    remainingCents[id] = Math.round(amount * 100)
  }
  for (const { from, to, amount } of transfers) {
    const cents = Math.round(amount * 100)
    remainingCents[from] = (remainingCents[from] ?? 0) + cents
    remainingCents[to] = (remainingCents[to] ?? 0) - cents
  }
  return remainingCents
}

describe('simplifyDebts — exact €0.01 debts and integer-cent precision', () => {
  it('settles an exact €0.01 debt instead of dropping it', () => {
    expect(simplifyDebts({ alice: 0.01, bob: -0.01 })).toEqual([
      { from: 'bob', to: 'alice', amount: 0.01 },
    ])
  })

  it('settles multiple exact €0.01 debts from multiple debtors', () => {
    const result = simplifyDebts({ alice: 0.02, bob: -0.01, carol: -0.01 })
    expect(result).toHaveLength(2)
    expect(result).toEqual(
      expect.arrayContaining([
        { from: 'bob', to: 'alice', amount: 0.01 },
        { from: 'carol', to: 'alice', amount: 0.01 },
      ])
    )
  })

  it('settles multiple exact €0.01 credits from a single debtor', () => {
    const result = simplifyDebts({ alice: 0.01, bob: 0.01, carol: -0.02 })
    expect(result).toHaveLength(2)
    expect(result).toEqual(
      expect.arrayContaining([
        { from: 'carol', to: 'alice', amount: 0.01 },
        { from: 'carol', to: 'bob', amount: 0.01 },
      ])
    )
  })

  it('avoids floating-point noise on binary-tricky cent amounts', () => {
    expect(simplifyDebts({ alice: 0.1 + 0.2, bob: -(0.1 + 0.2) })).toEqual([
      { from: 'bob', to: 'alice', amount: 0.3 },
    ])
    expect(simplifyDebts({ alice: 19.99, bob: -19.99 })).toEqual([
      { from: 'bob', to: 'alice', amount: 19.99 },
    ])
    expect(simplifyDebts({ alice: 0.29, bob: -0.29 })).toEqual([
      { from: 'bob', to: 'alice', amount: 0.29 },
    ])
    expect(simplifyDebts({ alice: 0.57, bob: -0.57 })).toEqual([
      { from: 'bob', to: 'alice', amount: 0.57 },
    ])
  })

  it('produces clean 2-decimal amounts across sequential odd-cent matches', () => {
    const result = simplifyDebts({ alice: 1.0, bob: -0.33, carol: -0.33, dave: -0.34 })
    for (const tx of result) {
      expect(Number(tx.amount.toFixed(2))).toBe(tx.amount)
    }
    expect(applyTransfers({ alice: 1.0, bob: -0.33, carol: -0.33, dave: -0.34 }, result)).toEqual({
      alice: 0,
      bob: 0,
      carol: 0,
      dave: 0,
    })
  })

  it('handles large balances accurately without cent drift', () => {
    const balances = { alice: 123456.78, bob: -70000.33, carol: -53456.45 }
    const result = simplifyDebts(balances)
    expect(applyTransfers(balances, result)).toEqual({ alice: 0, bob: 0, carol: 0 })
    for (const tx of result) {
      expect(Number(tx.amount.toFixed(2))).toBe(tx.amount)
    }
  })
})

describe('simplifyDebts — symmetric ±€0.005 dust boundary', () => {
  it('treats exact +0.005 and -0.005 as dust (settled to empty)', () => {
    expect(simplifyDebts({ alice: 0.005, bob: -0.005 })).toEqual([])
  })

  it('treats balances strictly under half a cent as dust', () => {
    expect(simplifyDebts({ alice: 0.004, bob: -0.004 })).toEqual([])
    expect(simplifyDebts({ alice: 0.0049, bob: -0.0049 })).toEqual([])
    expect(simplifyDebts({ alice: 0.0001, bob: -0.0001 })).toEqual([])
  })

  it('settles balances strictly above half a cent (±0.0051 and ±0.006) symmetrically', () => {
    expect(simplifyDebts({ alice: 0.0051, bob: -0.0051 })).toEqual([
      { from: 'bob', to: 'alice', amount: 0.01 },
    ])
    expect(simplifyDebts({ alice: 0.006, bob: -0.006 })).toEqual([
      { from: 'bob', to: 'alice', amount: 0.01 },
    ])
  })

  it('drops +0.005 creditor symmetrically to -0.005 debtor when paired with real debts', () => {
    // Creditor at exact +0.005 is dust — must NOT receive a €0.01 transfer.
    const posDust = simplifyDebts({ alice: 0.005, bob: 10.0, carol: -10.005 })
    expect(posDust.some((t) => t.to === 'alice')).toBe(false)

    // Debtor at exact -0.005 is dust — must NOT pay a €0.01 transfer.
    const negDust = simplifyDebts({ alice: 10.005, bob: -0.005, carol: -10.0 })
    expect(negDust.some((t) => t.from === 'bob')).toBe(false)
  })

  it('drops two ±0.005 dust entries symmetrically against an exact ±0.01 counterparty', () => {
    expect(simplifyDebts({ alice: 0.005, bob: 0.005, carol: -0.01 })).toEqual([])
    expect(simplifyDebts({ alice: 0.01, bob: -0.005, carol: -0.005 })).toEqual([])
  })

  it('keeps ±0.006 and drops ±0.004 symmetrically on both sides of zero', () => {
    expect(simplifyDebts({ alice: 0.01, bob: -0.006, carol: -0.004 })).toEqual([
      { from: 'bob', to: 'alice', amount: 0.01 },
    ])
    expect(simplifyDebts({ alice: 0.006, bob: 0.004, carol: -0.01 })).toEqual([
      { from: 'carol', to: 'alice', amount: 0.01 },
    ])
  })

  it('ignores tiny floating-point residue around zero', () => {
    const noise = 0.1 + 0.2 - 0.3
    expect(simplifyDebts({ alice: noise, bob: -noise })).toEqual([])
  })
})

describe('simplifyDebts — odd-cent splits, multi-payer, guests, payments & invariants', () => {
  it('handles an odd-cent 3-way split (€10.00 / 3)', () => {
    const share = 10 / 3
    const result = simplifyDebts({
      alice: 10 - share,
      bob: -share,
      carol: -share,
    })
    expect(result).toHaveLength(2)
    expect(result).toEqual(
      expect.arrayContaining([
        { from: 'bob', to: 'alice', amount: 3.33 },
        { from: 'carol', to: 'alice', amount: 3.33 },
      ])
    )
  })

  it('handles €0.02 split 3 ways (each debtor owes 0.0066... > 0.005)', () => {
    const share = 0.02 / 3
    const result = simplifyDebts({
      alice: 0.02 - share,
      bob: -share,
      carol: -share,
    })
    // Alice rounds to 0.01 (0.01333...), each debtor rounds to -0.01 (-0.00666...).
    // Total received cannot exceed alice's rounded credit (0.01).
    expect(result.length).toBeGreaterThanOrEqual(1)
    for (const tx of result) {
      expect(tx.to).toBe('alice')
      expect(tx.amount).toBe(0.01)
    }
  })

  it('drops €0.01 split 3 ways because each debtor share (-0.0033...) is dust', () => {
    const share = 0.01 / 3
    expect(
      simplifyDebts({
        alice: 0.01 - share,
        bob: -share,
        carol: -share,
      })
    ).toEqual([])
  })

  it('simplifies multi-payer + guest + partial-payment net balances to zero', () => {
    // Suppose Alice paid €60, Guest-1 paid €30 for a €90 bill split 3 ways (€30 each) with Bob,
    // and Bob already paid Alice €10.50:
    // Net: Alice = +30 - 10.50 = +19.50, Guest-1 = 0, Bob = -30 + 10.50 = -19.50
    const balances = { 'member-alice': 19.5, 'guest-1': 0, 'member-bob': -19.5 }
    expect(simplifyDebts(balances)).toEqual([
      { from: 'member-bob', to: 'member-alice', amount: 19.5 },
    ])
  })

  it('simplifies multi-debtor / multi-creditor balances in at most N-1 transfers preserving zero-net', () => {
    const balances = {
      'member-1': 45.23,
      'member-2': 18.07,
      'guest-3': 12.11,
      'member-4': 0.01,
      'member-5': -22.5,
      'member-6': -15.99,
      'guest-7': -14.03,
      'member-8': -11.45,
      'member-9': -11.44,
      'member-10': -0.01,
    }
    const result = simplifyDebts(balances)
    const nonZeroCount = Object.values(balances).filter((v) => v !== 0).length

    expect(result.length).toBeLessThanOrEqual(nonZeroCount - 1)
    for (const tx of result) {
      expect(tx.from).not.toBe(tx.to)
      expect(tx.amount).toBeGreaterThanOrEqual(0.01)
      expect(Number(tx.amount.toFixed(2))).toBe(tx.amount)
    }

    const remaining = applyTransfers(balances, result)
    for (const cents of Object.values(remaining)) {
      expect(cents).toBe(0)
    }
  })

  it('handles empty, single-member, all-zero, and negative-zero inputs safely without mutating input', () => {
    expect(simplifyDebts({})).toEqual([])
    expect(simplifyDebts({ alice: 0 })).toEqual([])
    expect(simplifyDebts({ alice: 0, bob: -0, carol: 0 })).toEqual([])
    expect(simplifyDebts({ alice: 15 })).toEqual([])

    const input = { alice: 12.34, bob: -12.34 }
    const snapshot = { ...input }
    simplifyDebts(input)
    expect(input).toEqual(snapshot)
  })
})
