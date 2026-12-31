// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { soundsLikeMoney, handedOver, moneyBills, byName } from './handedMoney'

const share = (member_id, shares = 1) => ({ member_id, shares })
const item = (id, total_price, ...memberIds) => ({
  id,
  total_price,
  item_shares: memberIds.map((m) => share(m)),
})
const bill = (overrides = {}) => ({
  id: 'b1',
  title: 'Debt',
  created_at: '2026-05-10T12:00:00Z',
  paid_by: 'm-alice',
  bill_payers: [],
  items: [item('i1', '20.00', 'm-bob')],
  ...overrides,
})

describe('soundsLikeMoney', () => {
  it.each([
    'Settle all balances',
    'settle all balances',
    'SETTLE ALL BALANCES',
    '  Settle all balances  ',
    'Pareggia tutti i bilanci',
    'pareggia tutti i bilanci',
    'PAREGGIA TUTTI I BILANCI',
  ])('treats Splitwise settlement name %j as surely a payment', (title) => {
    expect(soundsLikeMoney(title)).toBe('sure')
  })

  it.each([
    'Debt',
    'debt',
    'Loan',
    'Pay back',
    'Payback',
    'Settle up',
    'Money',
    'Transfer',
    'Debito',
    'Prestito',
    'Soldi',
    'Bonifico',
    'Rimborso',
    'Deuda',
    'Dette',
    'Schuld',
  ])('treats %j as maybe a payment', (title) => {
    expect(soundsLikeMoney(title)).toBe('maybe')
  })

  it.each([
    'Cashews',
    'Soldier costume',
    'Airport transfer',
    'Dinner',
    'Groceries',
    'Train tickets',
    'Coffee',
    'Rent',
    '',
    '   ',
    null,
    undefined,
  ])('returns null for %j', (title) => {
    expect(soundsLikeMoney(title)).toBeNull()
  })
})

describe('handedOver', () => {
  it('returns { from, to, amount } when one payer pays everything and one other member owns the single item', () => {
    expect(
      handedOver({
        paid_by: 'm-luca',
        bill_payers: [],
        items: [item('i1', '24.50', 'm-marta')],
      })
    ).toEqual({ from: 'm-luca', to: 'm-marta', amount: 24.5 })
  })

  it('sums multiple items to the cent when the same single other member is on every item', () => {
    const out = handedOver({
      paid_by: 'm-alice',
      bill_payers: [],
      items: [item('i1', '10.10', 'm-bob'), item('i2', '20.20', 'm-bob'), item('i3', '0.05', 'm-bob')],
    })
    expect(out).toEqual({ from: 'm-alice', to: 'm-bob', amount: 30.35 })
  })

  it('handles odd-cent numeric prices without floating-point drift', () => {
    const out = handedOver({
      paid_by: 'm-alice',
      bill_payers: [],
      items: [item('i1', 0.1, 'm-bob'), item('i2', 0.2, 'm-bob')],
    })
    expect(out).toEqual({ from: 'm-alice', to: 'm-bob', amount: 0.3 })
  })

  it('recognises a single payer represented in bill_payers when paid_by is null', () => {
    expect(
      handedOver({
        paid_by: null,
        bill_payers: [{ member_id: 'm-alice', amount: '15.00' }],
        items: [item('i1', '15.00', 'm-bob')],
      })
    ).toEqual({ from: 'm-alice', to: 'm-bob', amount: 15 })
  })

  it('rules out bills with multiple payers', () => {
    expect(
      handedOver({
        paid_by: null,
        bill_payers: [
          { member_id: 'm-alice', amount: '10.00' },
          { member_id: 'm-carol', amount: '10.00' },
        ],
        items: [item('i1', '20.00', 'm-bob')],
      })
    ).toBeNull()
  })

  it('rules out bills with no payer or no items', () => {
    expect(handedOver({ paid_by: null, bill_payers: [], items: [item('i1', '10.00', 'm-bob')] })).toBeNull()
    expect(handedOver({ paid_by: 'm-alice', bill_payers: [], items: [] })).toBeNull()
  })

  it('rules out bills where any item has nobody on it', () => {
    expect(
      handedOver({
        paid_by: 'm-alice',
        bill_payers: [],
        items: [item('i1', '10.00', 'm-bob'), item('i2', '5.00')],
      })
    ).toBeNull()
  })

  it('rules out bills where the payer shares an item', () => {
    expect(
      handedOver({
        paid_by: 'm-alice',
        bill_payers: [],
        items: [item('i1', '20.00', 'm-alice', 'm-bob')],
      })
    ).toBeNull()
    expect(
      handedOver({
        paid_by: 'm-alice',
        bill_payers: [],
        items: [item('i1', '20.00', 'm-alice')],
      })
    ).toBeNull()
  })

  it('rules out bills where a third person is on another item', () => {
    expect(
      handedOver({
        paid_by: 'm-alice',
        bill_payers: [],
        items: [item('i1', '10.00', 'm-bob'), item('i2', '10.00', 'm-carol')],
      })
    ).toBeNull()
  })

  it('rules out zero and negative totals', () => {
    expect(handedOver({ paid_by: 'm-alice', bill_payers: [], items: [item('i1', '0.00', 'm-bob')] })).toBeNull()
    expect(handedOver({ paid_by: 'm-alice', bill_payers: [], items: [item('i1', 0, 'm-bob')] })).toBeNull()
    expect(handedOver({ paid_by: 'm-alice', bill_payers: [], items: [item('i1', '-12.00', 'm-bob')] })).toBeNull()
  })
})

describe('moneyBills', () => {
  it('returns an empty list for no bills', () => {
    expect(moneyBills([])).toEqual([])
  })

  it('keeps only bills matching both the payment shape and a money-like name, preserving fields', () => {
    const bills = [
      bill({ id: 'sure-1', title: 'Settle all balances', created_at: '2026-01-05T10:00:00Z', paid_by: 'm-luca', items: [item('i1', '42.15', 'm-marta')] }),
      bill({ id: 'maybe-1', title: 'Prestito', created_at: '2026-02-01T10:00:00Z', paid_by: 'm-marta', items: [item('i2', '18.00', 'm-luca')] }),
      bill({ id: 'bad-name', title: 'Airport transfer', items: [item('i3', '30.00', 'm-bob')] }),
      bill({ id: 'dinner', title: 'Cashews', items: [item('i4', '7.50', 'm-bob')] }),
      bill({ id: 'shared-sure', title: 'Settle all balances', items: [item('i5', '20.00', 'm-alice', 'm-bob')] }),
      bill({ id: 'multi-payer', title: 'Debt', paid_by: null, bill_payers: [{ member_id: 'm-alice', amount: '5' }, { member_id: 'm-carol', amount: '5' }] }),
      bill({ id: 'zero', title: 'Loan', items: [item('i6', '0.00', 'm-bob')] }),
      bill({ id: 'third', title: 'Debt', items: [item('i7', '10.00', 'm-bob'), item('i8', '10.00', 'm-carol')] }),
      bill({ id: 'empty-item', title: 'Loan', items: [item('i9', '10.00', 'm-bob'), item('i10', '5.00')] }),
    ]

    expect(moneyBills(bills)).toEqual([
      { id: 'sure-1', title: 'Settle all balances', at: '2026-01-05T10:00:00Z', from: 'm-luca', to: 'm-marta', amount: 42.15 },
      { id: 'maybe-1', title: 'Prestito', at: '2026-02-01T10:00:00Z', from: 'm-marta', to: 'm-luca', amount: 18 },
    ])
  })
})

describe('byName', () => {
  it('returns an empty list for empty input', () => {
    expect(byName([])).toEqual([])
  })

  it('groups matching names across case and accents, separates sure vs maybe, and keeps bills oldest first', () => {
    const things = [
      { id: 'm-late', title: 'debt', at: '2026-06-10T10:00:00Z', from: 'm-alice', to: 'm-bob', amount: 12 },
      { id: 's-late', title: 'settle all balances', at: '2026-04-02T10:00:00Z', from: 'm-bob', to: 'm-alice', amount: 30 },
      { id: 'm-early', title: 'Debt', at: '2026-03-01T10:00:00Z', from: 'm-alice', to: 'm-bob', amount: 8 },
      { id: 's-early', title: 'Settle all balances', at: '2026-02-01T10:00:00Z', from: 'm-alice', to: 'm-bob', amount: 25 },
      { id: 'acc-1', title: 'Préstito', at: '2026-05-01T10:00:00Z', from: 'm-alice', to: 'm-bob', amount: 15 },
      { id: 'acc-2', title: 'prestito', at: '2026-05-15T10:00:00Z', from: 'm-bob', to: 'm-alice', amount: 10 },
    ]

    const groups = byName(things)
    expect(groups).toHaveLength(3)

    const settle = groups.find((g) => g.sure)
    expect(settle).toBeTruthy()
    expect(settle.list.map((t) => t.id)).toEqual(['s-early', 's-late'])

    const debts = groups.find((g) => g.title.toLowerCase() === 'debt')
    expect(debts.sure).toBe(false)
    expect(debts.list.map((t) => t.id)).toEqual(['m-early', 'm-late'])

    const loans = groups.find((g) => g.title.toLowerCase().startsWith('pr'))
    expect(loans.sure).toBe(false)
    expect(loans.list.map((t) => t.id)).toEqual(['acc-1', 'acc-2'])
  })
})
