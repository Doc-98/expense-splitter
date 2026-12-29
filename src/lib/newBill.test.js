import { describe, expect, it, vi } from 'vitest'
import { itemsFromScan, itemsTotal, makeItem, saveNewBill } from './newBill'

// Records every write; `fail` names the ones that should fail, e.g.
// 'insert items' or 'delete bills'.
function fakeSupabase(fail = []) {
  const log = []
  const run = (op, table, payload) => {
    log.push({ op: `${op} ${table}`, payload })
    return Promise.resolve({ error: fail.includes(`${op} ${table}`) ? { message: `${op} ${table} failed` } : null })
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

const milk = { ...makeItem({ name: 'Milk', unit_price: 1.29, quantity: 2, total_price: 2.58 }), buyerIds: ['a', 'b'] }
const soap = { ...makeItem({ name: 'Soap', unit_price: 1.95, quantity: 1, total_price: 1.95 }), buyerIds: ['a'], category_id: 'c1' }
const bill = {
  id: 'bill-1',
  groupId: 'g1',
  title: 'Groceries',
  note: '',
  paidBy: 'a',
  categoryId: null,
  createdAt: '2026-12-23T10:00:00.000Z',
  createdBy: 'user-1',
  defaultBuyerIds: null,
  items: [milk, soap],
}

describe('saveNewBill', () => {
  it('writes the bill, then its items, then who splits each', async () => {
    const db = fakeSupabase()
    expect(await saveNewBill(db, bill)).toEqual({ error: null })
    expect(db.ops()).toEqual(['insert bills', 'insert items', 'insert item_shares'])
    expect(db.log[0].payload).toMatchObject({ id: 'bill-1', group_id: 'g1', title: 'Groceries', paid_by: 'a', note: null })
    expect(db.log[1].payload).toEqual([
      { id: milk.id, bill_id: 'bill-1', name: 'Milk', unit_price: 1.29, quantity: 2, total_price: 2.58, category_id: null },
      { id: soap.id, bill_id: 'bill-1', name: 'Soap', unit_price: 1.95, quantity: 1, total_price: 1.95, category_id: 'c1' },
    ])
    expect(db.log[2].payload).toEqual([
      { item_id: milk.id, member_id: 'a', shares: 1 },
      { item_id: milk.id, member_id: 'b', shares: 1 },
      { item_id: soap.id, member_id: 'a', shares: 1 },
    ])
  })

  it("saves a scanned item's printed name, and whether its name is only suggested", async () => {
    const db = fakeSupabase()
    const scanned = { ...milk, printed_name: 'MLK', name_suggested: true }
    await saveNewBill(db, { ...bill, items: [scanned, soap] })
    expect(db.log[1].payload.map((it) => [it.printed_name, it.name_suggested])).toEqual([['MLK', true], [null, false]])
  })

  it('writes only the bill when there are no items, and no shares when no one splits', async () => {
    const empty = fakeSupabase()
    await saveNewBill(empty, { ...bill, items: [] })
    expect(empty.ops()).toEqual(['insert bills'])

    const unassigned = fakeSupabase()
    await saveNewBill(unassigned, { ...bill, items: [{ ...milk, buyerIds: [] }] })
    expect(unassigned.ops()).toEqual(['insert bills', 'insert items'])
  })

  const paidByTwo = { ...bill, paidBy: null, payers: [{ member_id: 'a', amount: 3 }, { member_id: 'b', amount: 1.53 }] }

  it('writes what each one paid when several did', async () => {
    const db = fakeSupabase()
    expect(await saveNewBill(db, paidByTwo)).toEqual({ error: null })
    expect(db.log[0].payload).toMatchObject({ paid_by: null })
    expect(db.log.find((l) => l.op === 'insert bill_payers').payload).toEqual([
      { bill_id: 'bill-1', member_id: 'a', amount: 3 },
      { bill_id: 'bill-1', member_id: 'b', amount: 1.53 },
    ])
  })

  it.each(['insert bills', 'insert bill_payers', 'insert items', 'insert item_shares'])('removes the bill again when "%s" fails', async (step) => {
    const db = fakeSupabase([step])
    const { error } = await saveNewBill(db, paidByTwo)
    expect(error).toBe(`Couldn't save this bill: ${step} failed`)
    expect(db.log.at(-1)).toEqual({ op: 'delete bills', payload: 'bill-1' })
  })

  it('still reports the first problem when the clean-up fails too', async () => {
    const { error } = await saveNewBill(fakeSupabase(['insert items', 'delete bills']), bill)
    expect(error).toContain('insert items failed')
  })

  it('clears what a failed attempt may have left before trying again', async () => {
    const db = fakeSupabase()
    await saveNewBill(db, bill, { retry: true })
    expect(db.ops()).toEqual(['delete bills', 'insert bills', 'insert items', 'insert item_shares'])
  })

  it("doesn't write anything when that clearing fails", async () => {
    const db = fakeSupabase(['delete bills'])
    expect((await saveNewBill(db, bill, { retry: true })).error).toBeTruthy()
    expect(db.ops()).toEqual(['delete bills'])
  })

  it('reports a dropped connection as such', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = { from: () => ({ insert: () => Promise.reject(new Error('Failed to fetch')), delete: () => ({ eq: () => Promise.reject(new Error('Failed to fetch')) }) }) }
    expect((await saveNewBill(db, bill)).error).toMatch(/couldn't reach the server/i)
    vi.restoreAllMocks()
  })
})

describe('items on the page', () => {
  it('turns a scan into items, matching categories by name', () => {
    const items = itemsFromScan(
      [{ name: 'Milk', unit_price: '1.29', quantity: 2, category: 'groceries' }, { unit_price: 3, category: 'Unknown' }],
      [{ id: 'c1', name: 'Groceries' }]
    )
    expect(items[0]).toMatchObject({ name: 'Milk', unit_price: 1.29, quantity: 2, total_price: 2.58, category_id: 'c1', scanned: true, buyerIds: null })
    expect(items[1]).toMatchObject({ name: 'Item', quantity: 1, total_price: 3, category_id: null })
    expect(items[0].id).not.toBe(items[1].id)
  })

  it("gives an item its past category only when the bill has none", () => {
    const parsed = [{ name: 'Milk', unit_price: 1, pastCategory: 'Groceries' }]
    const groups = [{ id: 'c1', name: 'Groceries' }]
    expect(itemsFromScan(parsed, groups, null)[0].category_id).toBe('c1')
    expect(itemsFromScan(parsed, groups, 'c2')[0].category_id).toBeNull()
  })

  it('takes a scanned discount off the total', () => {
    const items = itemsFromScan([{ name: 'Steak', unit_price: 10, quantity: 1 }, { name: 'Discount', unit_price: -1.25, quantity: 1 }], [])
    expect(itemsTotal(items)).toBe(8.75)
  })

  it('adds up without floating-point dust', () => {
    expect(itemsTotal([{ total_price: 0.1 }, { total_price: 0.2 }])).toBe(0.3)
    expect(itemsTotal([])).toBe(0)
  })
})
