// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { computeBalances, computeSpendingTotals, computeDailyTotalsForUser, simplifyDebts } from './settlement'

describe('computeBalances', () => {
  it('splits a single-payer bill evenly between two equal shares', () => {
    // Alice pays $20 for an item split evenly between Alice and Bob.
    const bills = [{ id: 'b1', paid_by: 'alice' }]
    const items = [{ id: 'i1', bill_id: 'b1', total_price: 20 }]
    const itemShares = [
      { item_id: 'i1', user_id: 'alice', shares: 1 },
      { item_id: 'i1', user_id: 'bob', shares: 1 },
    ]
    const balances = computeBalances({ bills, items, itemShares })
    expect(balances.alice).toBe(10) // fronted 20, owes 10 -> net +10
    expect(balances.bob).toBe(-10) // fronted 0, owes 10 -> net -10
  })

  it('weights shares proportionally, not evenly, when shares differ', () => {
    // A $30 item split 2:1 between Alice and Bob (Alice had two servings).
    const bills = [{ id: 'b1', paid_by: 'alice' }]
    const items = [{ id: 'i1', bill_id: 'b1', total_price: 30 }]
    const itemShares = [
      { item_id: 'i1', user_id: 'alice', shares: 2 },
      { item_id: 'i1', user_id: 'bob', shares: 1 },
    ]
    const balances = computeBalances({ bills, items, itemShares })
    // Alice owes 20 of her own 30 fronted -> net +10; Bob owes 10 -> net -10.
    expect(balances.alice).toBe(10)
    expect(balances.bob).toBe(-10)
  })

  it('credits each multi-payer their own contributed amount, not the bill total', () => {
    const bills = [{ id: 'b1', payers: [{ member_id: 'alice', amount: 12 }, { member_id: 'bob', amount: 8 }] }]
    const items = [{ id: 'i1', bill_id: 'b1', total_price: 20 }]
    const itemShares = [
      { item_id: 'i1', user_id: 'alice', shares: 1 },
      { item_id: 'i1', user_id: 'bob', shares: 1 },
    ]
    const balances = computeBalances({ bills, items, itemShares })
    expect(balances.alice).toBe(2) // fronted 12, owes 10 -> +2
    expect(balances.bob).toBe(-2) // fronted 8, owes 10 -> -2
  })

  it('ignores a bill.payers array with a paid_by also set (payers wins)', () => {
    const bills = [{ id: 'b1', paid_by: 'bob', payers: [{ member_id: 'alice', amount: 20 }] }]
    const items = [{ id: 'i1', bill_id: 'b1', total_price: 20 }]
    const itemShares = [{ item_id: 'i1', user_id: 'alice', shares: 1 }]
    const balances = computeBalances({ bills, items, itemShares })
    expect(balances.bob).toBeUndefined()
    expect(balances.alice).toBe(20 - 20)
  })

  it('applies a recorded payment as a balance transfer', () => {
    const bills = []
    const items = []
    const itemShares = []
    const payments = [{ from_user: 'bob', to_user: 'alice', amount: 10 }]
    const balances = computeBalances({ bills, items, itemShares, payments })
    expect(balances.bob).toBe(10) // paying reduces what bob owes / increases what he's owed
    expect(balances.alice).toBe(-10)
  })

  it('skips an item whose shares add up to zero, rather than dividing by zero', () => {
    const bills = [{ id: 'b1', paid_by: 'alice' }]
    const items = [{ id: 'i1', bill_id: 'b1', total_price: 10 }]
    const itemShares = [{ item_id: 'i1', user_id: 'bob', shares: 0 }]
    expect(() => computeBalances({ bills, items, itemShares })).not.toThrow()
    const balances = computeBalances({ bills, items, itemShares })
    expect(balances.bob).toBeUndefined()
    expect(balances.alice).toBe(10) // fronted 10, owes nothing (no valid shares)
  })

  it('rounds to the cent and does not compound floating-point drift across many items', () => {
    const bills = [{ id: 'b1', paid_by: 'alice' }]
    const items = Array.from({ length: 7 }, (_, i) => ({ id: `i${i}`, bill_id: 'b1', total_price: 10.01 }))
    const itemShares = items.flatMap((it) => [
      { item_id: it.id, user_id: 'alice', shares: 1 },
      { item_id: it.id, user_id: 'bob', shares: 2 },
    ])
    const balances = computeBalances({ bills, items, itemShares })
    // Balances must still sum to zero (nobody's money vanished or appeared).
    const total = Object.values(balances).reduce((a, b) => a + b, 0)
    expect(Math.round(total * 100) / 100).toBe(0)
  })
})

describe('computeSpendingTotals', () => {
  it('tracks paid and consumed separately per person', () => {
    const bills = [{ id: 'b1', paid_by: 'alice' }]
    const items = [{ id: 'i1', bill_id: 'b1', total_price: 20 }]
    const itemShares = [
      { item_id: 'i1', user_id: 'alice', shares: 1 },
      { item_id: 'i1', user_id: 'bob', shares: 1 },
    ]
    const totals = computeSpendingTotals({ bills, items, itemShares })
    expect(totals.alice).toEqual({ paid: 20, consumed: 10 })
    expect(totals.bob).toEqual({ paid: 0, consumed: 10 })
  })
})

describe('computeDailyTotalsForUser', () => {
  it('buckets by local calendar day and by category', () => {
    const bills = [{ id: 'b1', paid_by: 'alice', created_at: '2026-03-05T10:00:00', category_id: 'groceries' }]
    const items = [{ id: 'i1', bill_id: 'b1', total_price: 20, category_id: null }]
    const itemShares = [{ item_id: 'i1', user_id: 'alice', shares: 1 }]
    const categoryNameById = new Map([['groceries', 'Groceries']])

    const daily = computeDailyTotalsForUser('alice', { bills, items, itemShares, categoryNameById })
    expect(daily['2026-03-05']).toEqual({
      paid: 20,
      consumed: 20,
      categories: { Groceries: 20 },
    })
  })

  it('falls back to "Uncategorized" with no category anywhere', () => {
    const bills = [{ id: 'b1', paid_by: 'alice', created_at: '2026-03-05T10:00:00', category_id: null }]
    const items = [{ id: 'i1', bill_id: 'b1', total_price: 5, category_id: null }]
    const itemShares = [{ item_id: 'i1', user_id: 'alice', shares: 1 }]

    const daily = computeDailyTotalsForUser('alice', { bills, items, itemShares })
    expect(daily['2026-03-05'].categories).toEqual({ Uncategorized: 5 })
  })

  it('only includes days/items the requested user actually touched', () => {
    const bills = [{ id: 'b1', paid_by: 'bob', created_at: '2026-03-05T10:00:00' }]
    const items = [{ id: 'i1', bill_id: 'b1', total_price: 10 }]
    const itemShares = [{ item_id: 'i1', user_id: 'bob', shares: 1 }]

    const daily = computeDailyTotalsForUser('alice', { bills, items, itemShares })
    expect(daily).toEqual({})
  })
})

describe('simplifyDebts', () => {
  it('produces no payments when everyone is already even', () => {
    expect(simplifyDebts({ alice: 0, bob: 0 })).toEqual([])
  })

  it('matches a single debtor directly to a single creditor', () => {
    const transactions = simplifyDebts({ alice: 10, bob: -10 })
    expect(transactions).toEqual([{ from: 'bob', to: 'alice', amount: 10 }])
  })

  it('settles a three-way split with fewer than N-1 payments where possible', () => {
    // Alice is owed 10 total, split between Bob (-6) and Carol (-4).
    const transactions = simplifyDebts({ alice: 10, bob: -6, carol: -4 })
    const totalPaid = transactions.reduce((sum, t) => sum + t.amount, 0)
    expect(totalPaid).toBe(10)
    // Every debtor's payment(s) should sum to what they owed.
    const byDebtor = transactions.reduce((acc, t) => {
      acc[t.from] = (acc[t.from] || 0) + t.amount
      return acc
    }, {})
    expect(byDebtor.bob).toBe(6)
    expect(byDebtor.carol).toBe(4)
  })

  it('ignores balances within a cent of zero (rounding noise)', () => {
    expect(simplifyDebts({ alice: 0.005, bob: -0.005 })).toEqual([])
    expect(simplifyDebts({ alice: 0.004, bob: -0.004 })).toEqual([])
    expect(simplifyDebts({ alice: 1e-10, bob: -1e-10 })).toEqual([])
  })

  it('settles an exact one-cent debt instead of dropping it as noise', () => {
    expect(simplifyDebts({ alice: 0.01, bob: -0.01 })).toEqual([{ from: 'bob', to: 'alice', amount: 0.01 }])
  })

  it('includes a one-cent debtor alongside bigger ones', () => {
    const transactions = simplifyDebts({ alice: 10.01, bob: -10, carol: -0.01 })
    expect(transactions).toEqual([
      { from: 'bob', to: 'alice', amount: 10 },
      { from: 'carol', to: 'alice', amount: 0.01 },
    ])
  })

  it('does not leave a final cent unpaid after a partial match', () => {
    // Bob pays Alice 5.00 first; the 0.01 he still owes goes to Carol.
    const transactions = simplifyDebts({ alice: 5, carol: 0.01, bob: -5.01 })
    expect(transactions).toEqual([
      { from: 'bob', to: 'alice', amount: 5 },
      { from: 'bob', to: 'carol', amount: 0.01 },
    ])
  })

  it('produces exact cent amounts from float-noisy balances', () => {
    // 0.1 + 0.2 style noise, as balances summed in JS can carry.
    const transactions = simplifyDebts({ alice: 0.1 + 0.2, bob: -(0.1 + 0.2) })
    expect(transactions).toEqual([{ from: 'bob', to: 'alice', amount: 0.3 }])
  })

  it('pays out exactly what everyone owes, to the cent, across many people', () => {
    const balances = { a: 33.34, b: 33.33, c: -22.22, d: -22.22, e: -22.23 }
    const transactions = simplifyDebts(balances)
    const net = {}
    for (const t of transactions) {
      net[t.from] = (net[t.from] || 0) - Math.round(t.amount * 100)
      net[t.to] = (net[t.to] || 0) + Math.round(t.amount * 100)
    }
    for (const [id, amount] of Object.entries(balances)) {
      expect(net[id]).toBe(Math.round(amount * 100))
    }
    expect(transactions.every((t) => Number.isInteger(Math.round(t.amount * 100)) && t.amount > 0)).toBe(true)
  })

  it('treats string amounts (numeric columns from the database) the same as numbers', () => {
    expect(simplifyDebts({ alice: '12.50', bob: '-12.50' })).toEqual([{ from: 'bob', to: 'alice', amount: 12.5 }])
  })

  it('stops cleanly when credits and debts are off by a rounding cent', () => {
    const transactions = simplifyDebts({ alice: 10, bob: -10.01 })
    expect(transactions).toEqual([{ from: 'bob', to: 'alice', amount: 10 }])
  })
})

// Cent-precision and dust-boundary cases, from the black-box pass on the
// integer-cent simplifyDebts (Brief 2).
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

describe('half-cent rounding of shares (half away from zero, like Postgres round(x, 2))', () => {
  const bills = [{ id: 'b1', paid_by: 'a', created_at: '2026-05-02T12:00:00Z' }]
  const shares = [
    { item_id: 'i1', user_id: 'a', shares: 1 },
    { item_id: 'i1', user_id: 'b', shares: 1 },
  ]

  it('rounds a positive exact half cent up in spending totals and daily totals', () => {
    const items = [{ id: 'i1', bill_id: 'b1', total_price: 2.01 }]
    expect(computeSpendingTotals({ bills, items, itemShares: shares }).b.consumed).toBe(1.01)
    const daily = computeDailyTotalsForUser('b', { bills, items, itemShares: shares })
    expect(Object.values(daily)[0].consumed).toBe(1.01)
  })

  it('rounds a negative exact half cent away from zero', () => {
    const items = [{ id: 'i1', bill_id: 'b1', total_price: -0.01 }]
    expect(computeSpendingTotals({ bills, items, itemShares: shares }).b.consumed).toBe(-0.01)
    const daily = computeDailyTotalsForUser('b', { bills, items, itemShares: shares })
    expect(Object.values(daily)[0].consumed).toBe(-0.01)
  })

  it('rounds 0.01 split two ways up to 0.01 and 10.00 split three ways to 3.33', () => {
    const half = [{ id: 'i1', bill_id: 'b1', total_price: 0.01 }]
    const totals = computeSpendingTotals({ bills, items: half, itemShares: shares })
    expect(totals.a.consumed).toBe(0.01)
    expect(totals.b.consumed).toBe(0.01)

    const thirds = [
      { item_id: 'i1', user_id: 'a', shares: 1 },
      { item_id: 'i1', user_id: 'b', shares: 1 },
      { item_id: 'i1', user_id: 'c', shares: 1 },
    ]
    const ten = [{ id: 'i1', bill_id: 'b1', total_price: 10 }]
    const spent = computeSpendingTotals({ bills, items: ten, itemShares: thirds })
    expect([spent.a.consumed, spent.b.consumed, spent.c.consumed]).toEqual([3.33, 3.33, 3.33])
    expect(Object.values(computeDailyTotalsForUser('a', { bills, items: ten, itemShares: thirds }))[0].consumed).toBe(3.33)
  })

  it('sums unrounded portions within a day (6.67) but rounds each day on its own (3.33 + 3.33)', () => {
    const items = [
      { id: 'i1', bill_id: 'b1', total_price: 10 },
      { id: 'i2', bill_id: 'b2', total_price: 10 },
    ]
    const thirds = ['i1', 'i2'].flatMap((item_id) => ['a', 'b', 'c'].map((user_id) => ({ item_id, user_id, shares: 1 })))
    const sameDay = [
      { id: 'b1', paid_by: 'a', created_at: '2026-02-01T10:00:00Z' },
      { id: 'b2', paid_by: 'a', created_at: '2026-02-01T14:00:00Z' },
    ]
    expect(computeDailyTotalsForUser('a', { bills: sameDay, items, itemShares: thirds })['2026-02-01'].consumed).toBe(6.67)

    const twoDays = [
      { id: 'b1', paid_by: 'a', created_at: '2026-02-01T12:00:00Z' },
      { id: 'b2', paid_by: 'a', created_at: '2026-02-02T12:00:00Z' },
    ]
    const daily = computeDailyTotalsForUser('a', { bills: twoDays, items, itemShares: thirds })
    expect(daily['2026-02-01'].consumed).toBe(3.33)
    expect(daily['2026-02-02'].consumed).toBe(3.33)
  })
})
