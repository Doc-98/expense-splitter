// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

const { mockRows, mockFrom } = vi.hoisted(() => ({ mockRows: vi.fn(), mockFrom: vi.fn() }))
vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom } }))
vi.mock('./fetchAllRows', () => ({ fetchAllRows: mockRows }))

import { fetchPriceRows, findPriceChange } from './priceChange'

const bought = (name, unitPrice, on, billId = on) => ({ name, unitPrice, billId, at: new Date(`${on}T12:00:00`) })

describe('findPriceChange', () => {
  it('finds something that always cost the same and now costs more', () => {
    const rows = [bought('Olive oil', 7.9, '2026-09-01'), bought('olive  oil', 7.9, '2026-10-01'), bought('Olive oil', 8.9, '2026-11-10')]
    expect(findPriceChange(rows, '2026-11')).toEqual({ name: 'Olive oil', from: 7.9, to: 8.9, percent: 13 })
  })

  it('leaves out what never had one price, like anything sold by weight', () => {
    const rows = [bought('Apples', 2.1, '2026-09-01'), bought('Apples', 1.8, '2026-10-01'), bought('Apples', 2.6, '2026-11-10')]
    expect(findPriceChange(rows, '2026-11')).toBeNull()
  })

  it('needs two earlier bills, not two lines of one', () => {
    const rows = [bought('Coffee', 4, '2026-10-01'), bought('Coffee', 4, '2026-10-01'), bought('Coffee', 5, '2026-11-10')]
    expect(findPriceChange(rows, '2026-11')).toBeNull()
  })

  it('ignores unbelievable jumps, unchanged prices and other months', () => {
    const before = [bought('Milk', 1, '2026-09-01'), bought('Milk', 1, '2026-10-01')]
    expect(findPriceChange([...before, bought('Milk', 9, '2026-11-10')], '2026-11')).toBeNull()
    expect(findPriceChange([...before, bought('Milk', 1, '2026-11-10')], '2026-11')).toBeNull()
    expect(findPriceChange([...before, bought('Milk', 1.2, '2026-12-10')], '2026-11')).toBeNull()
  })

  it('picks the largest move, down as well as up', () => {
    const rows = ['Milk', 'Eggs'].flatMap((n) => [bought(n, 2, '2026-09-01'), bought(n, 2, '2026-10-01')])
    rows.push(bought('Milk', 2.1, '2026-11-10'), bought('Eggs', 1.5, '2026-11-10'))
    expect(findPriceChange(rows, '2026-11')).toMatchObject({ name: 'Eggs', percent: -25 })
  })
})

describe('findPriceChange, how big a change', () => {
  it.each([[10.1, null], [10.2, 2], [16, 60], [16.1, null]])('from 10 to %s', (to, percent) => {
    const rows = [bought('Bread', 10, '2026-09-01'), bought('Bread', 10, '2026-10-01'), bought('Bread', to, '2026-11-05')]
    expect(findPriceChange(rows, '2026-11')?.percent ?? null).toBe(percent)
  })
})

describe('fetchPriceRows', () => {
  it('asks only for your own items, in your groups, over the months it needs', async () => {
    const asked = []
    const query = new Proxy({}, { get: (_, step) => (...args) => (asked.push([step, ...args]), query) })
    mockFrom.mockReturnValue(query)
    mockRows.mockImplementation(async (build) => (build(), []))
    await fetchPriceRows([{ id: 'g1', member_id: 'm1' }, { id: 'g2', member_id: 'm2' }], '2026-11')
    expect(asked).toContainEqual(['in', 'item_shares.member_id', ['m1', 'm2']])
    expect(asked).toContainEqual(['in', 'bills.group_id', ['g1', 'g2']])
    expect(asked).toContainEqual(['gte', 'bills.created_at', new Date(2026, 4, 1).toISOString()])
    expect(asked).toContainEqual(['lt', 'bills.created_at', new Date(2026, 11, 1).toISOString()])
  })

  it('leaves out an amount saved without items, whose one item is named like the bill', async () => {
    const row = (name, title) => ({ name, unit_price: 30, bill_id: title, bills: { title, created_at: '2026-11-05T12:00:00Z' } })
    mockRows.mockResolvedValue([row('Dinner', 'dinner '), row('Olive oil', 'Groceries')])
    expect((await fetchPriceRows([{ id: 'g1', member_id: 'm1' }], '2026-11')).map((r) => r.name)).toEqual(['Olive oil'])
  })
})
