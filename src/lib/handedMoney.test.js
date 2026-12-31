// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { byName, handedOver, moneyBills, soundsLikeMoney } from './handedMoney'

const item = (total_price, ...ids) => ({ total_price, item_shares: ids.map((member_id) => ({ member_id, shares: 1 })) })
const bill = (id, title, more) => ({ id, title, created_at: '2026-03-05T10:00:00Z', paid_by: 'a', bill_payers: [], items: [item('10.00', 'b')], ...more })

describe('soundsLikeMoney', () => {
  it('is sure of Splitwise’s own names for settling up', () => {
    expect(['Settle all balances', ' pareggia tutti i bilanci '].map(soundsLikeMoney)).toEqual(['sure', 'sure'])
  })

  it('knows words for debts, loans and paying back, in any case and accent', () => {
    const names = [
      'Debt', 'loan for the tickets', 'Deposit paid back', 'Paid me back', 'Settle up', 'Settlement', 'Reimbursement', 'Money', 'Cash', 'you owe me',
      'Debito', 'Prestito', 'Rimborso treno', 'Soldi', 'Bonifico', 'Préstamo', 'Deuda', 'Remboursement', 'Dette', 'Schulden', 'Überweisung', 'Dívida', 'Bizum',
      'Transfer', ' bank transfer ',
    ]
    expect(names.filter((name) => soundsLikeMoney(name) !== 'maybe')).toEqual([])
  })

  it('leaves ordinary shopping alone', () => {
    const names = [
      'Cashews', 'Moneyball tickets', 'Solder', 'Soldier costume', 'Settler game', 'Flowers', 'Bowels', 'Back pain cream', 'Prettige koffie', 'Argentina guide', 'Pixar film', 'Airport transfer', 'Dinner', 'Saldatore', '',
    ]
    expect([...names, null, undefined].filter((name) => soundsLikeMoney(name) !== null)).toEqual([])
  })
})

describe('handedOver', () => {
  it('is from who paid to the one who owes all of it', () => {
    expect(handedOver(bill('1', 'Debt'))).toEqual({ from: 'a', to: 'b', amount: 10 })
    expect(handedOver(bill('1', 'Debt', { items: [item('0.10', 'b'), item(0.2, 'b')] }))).toEqual({ from: 'a', to: 'b', amount: 0.3 })
  })

  it('is nothing else', () => {
    const others = [
      { paid_by: null },
      { bill_payers: [{ member_id: 'a', amount: 10 }] },
      { paid_by: null, bill_payers: [{ member_id: 'a', amount: 5 }, { member_id: 'c', amount: 5 }] },
      { items: [] },
      { items: [item(10)] },
      { items: [item(10, 'a')] },
      { items: [item(10, 'a', 'b')] },
      { items: [item(10, 'b'), item(5, 'c')] },
      { items: [item(10, 'b'), item(5)] },
      { items: [item(0, 'b')] },
      { items: [item('-12.00', 'b')] },
    ]
    expect(others.map((more) => handedOver(bill('1', 'Debt', more)))).toEqual(others.map(() => null))
  })
})

describe('moneyBills and byName', () => {
  it('asks about those with the name and the shape, oldest first', () => {
    const bills = [
      bill('late', 'Debt', { created_at: '2026-05-01T10:00:00Z' }),
      bill('early', 'Loan'),
      bill('dinner', 'Dinner'),
      bill('shared', 'Debt', { items: [item(10, 'a', 'b')] }),
      bill('real', 'Debt', { real_bill: true }),
    ]
    expect(moneyBills(bills).map((b) => b.id)).toEqual(['early', 'late'])
  })

  it('puts the same name together, the sure ones first, then what comes back most', () => {
    const groups = byName([{ title: 'Loan' }, { title: 'Debt' }, { title: 'débt ' }, { title: 'Settle all balances' }])
    expect(groups.map((g) => [g.title, g.sure, g.list.length])).toEqual([
      ['Settle all balances', true, 1],
      ['Debt', false, 2],
      ['Loan', false, 1],
    ])
  })
})
