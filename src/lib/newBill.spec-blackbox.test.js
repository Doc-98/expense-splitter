import { describe, expect, it } from 'vitest'
import { itemsTotal, makeItem, saveNewBill } from './newBill'

function fakeSupabase(fail = []) {
  const log = []
  const run = (op, table, payload) => {
    log.push({ op: `${op} ${table}`, payload })
    return Promise.resolve({
      error: fail.includes(`${op} ${table}`) ? { message: `${op} ${table} failed` } : null,
    })
  }
  return {
    log,
    ops: () => log.map((l) => l.op),
    from: (table) => ({
      insert: (rows) => run('insert', table, rows),
      delete: () => ({ eq: (_column, id) => run('delete', table, id) }),
    }),
  }
}

const milk = { ...makeItem({ name: 'Milk', unit_price: 1.29, quantity: 2, total_price: 2.58 }), buyerIds: ['you', 'marta'] }
const soap = { ...makeItem({ name: 'Soap', unit_price: 1.95, quantity: 1, total_price: 1.95, category_id: 'c1' }), buyerIds: ['you'] }

const baseBill = (over = {}) => ({
  id: 'bill-1',
  groupId: 'g1',
  title: 'Groceries',
  note: '',
  paidBy: 'you',
  payers: [],
  categoryId: null,
  createdAt: '2026-12-23T10:00:00.000Z',
  createdBy: 'user-1',
  defaultBuyerIds: null,
  items: [milk, soap],
  ...over,
})

describe('newBill (black-box)', () => {
  describe('makeItem', () => {
    it('assigns distinct ids and preserves provided fields', () => {
      const a = makeItem({ name: 'Bread', unit_price: 2.5, quantity: 1, total_price: 2.5, category_id: 'c1' })
      const b = makeItem({ name: 'Bread', unit_price: 2.5, quantity: 1, total_price: 2.5 })
      expect(a.id).toBeTruthy()
      expect(a.id).not.toBe(b.id)
      expect(a).toMatchObject({ name: 'Bread', unit_price: 2.5, quantity: 1, total_price: 2.5, category_id: 'c1' })
    })
  })

  describe('itemsTotal', () => {
    it('sums item totals accurately including odd cents, refunds and empty lists', () => {
      expect(itemsTotal([])).toBe(0)
      expect(itemsTotal([{ total_price: 0.1 }, { total_price: 0.2 }])).toBe(0.3)
      expect(itemsTotal([{ total_price: 10 }, { total_price: -3.5 }])).toBe(6.5)
      expect(itemsTotal([{ total_price: -10 }])).toBe(-10)
    })
  })

  describe('saveNewBill', () => {
    it('writes a single-payer bill with items and shares without writing bill_payers', async () => {
      const db = fakeSupabase()
      expect(await saveNewBill(db, baseBill())).toEqual({ error: null })
      expect(db.ops()).toEqual(['insert bills', 'insert items', 'insert item_shares'])
      expect(db.log[0].payload).toMatchObject({
        id: 'bill-1',
        group_id: 'g1',
        title: 'Groceries',
        paid_by: 'you',
        note: null,
      })
    })

    it('writes a multi-payer bill with paid_by null and rows in bill_payers', async () => {
      const db = fakeSupabase()
      const payers = [
        { member_id: 'you', amount: 3 },
        { member_id: 'marta', amount: 1.53 },
      ]
      expect(await saveNewBill(db, baseBill({ paidBy: null, payers }))).toEqual({ error: null })
      expect(db.log[0].payload).toMatchObject({ id: 'bill-1', paid_by: null })
      const bp = db.log.find((l) => l.op === 'insert bill_payers')
      expect(bp).toBeDefined()
      expect(bp.payload).toEqual([
        { bill_id: 'bill-1', member_id: 'you', amount: 3 },
        { bill_id: 'bill-1', member_id: 'marta', amount: 1.53 },
      ])
    })

    it.each(['insert bills', 'insert bill_payers', 'insert items', 'insert item_shares'])(
      'rolls back the bill when "%s" fails',
      async (step) => {
        const db = fakeSupabase([step])
        const payers = [
          { member_id: 'you', amount: 3 },
          { member_id: 'marta', amount: 1.53 },
        ]
        const { error } = await saveNewBill(db, baseBill({ paidBy: null, payers }))
        expect(error).toContain(`${step} failed`)
        expect(db.log.at(-1)).toEqual({ op: 'delete bills', payload: 'bill-1' })
      }
    )

    it('still returns the original error if cleanup deletion fails', async () => {
      const db = fakeSupabase(['insert bill_payers', 'delete bills'])
      const payers = [
        { member_id: 'you', amount: 3 },
        { member_id: 'marta', amount: 1.53 },
      ]
      const { error } = await saveNewBill(db, baseBill({ paidBy: null, payers }))
      expect(error).toContain('insert bill_payers failed')
    })

    it('skips item_shares when nobody shares the items, and skips items when empty', async () => {
      const empty = fakeSupabase()
      await saveNewBill(empty, baseBill({ items: [] }))
      expect(empty.ops()).toEqual(['insert bills'])

      const unassigned = fakeSupabase()
      await saveNewBill(unassigned, baseBill({ items: [{ ...milk, buyerIds: [] }] }))
      expect(unassigned.ops()).toEqual(['insert bills', 'insert items'])
    })
  })
})
