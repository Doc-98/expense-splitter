// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockRpc, mockFrom, mockFetchAllRows } = vi.hoisted(() => ({ mockRpc: vi.fn(), mockFrom: vi.fn(), mockFetchAllRows: vi.fn() }))
vi.mock('../supabaseClient', () => ({ supabase: { rpc: mockRpc, from: mockFrom } }))
vi.mock('./fetchAllRows', () => ({ fetchAllRows: mockFetchAllRows }))

import { addImport, fetchLastImport, fetchWhatsHere, undoImport } from './imports'

// Answers `result` at the end of any chain, and remembers what it was asked.
function table(result) {
  const calls = []
  const query = new Proxy(
    {},
    {
      get: (_, name) =>
        name === 'then' ? (resolve) => resolve(result) : (...args) => (calls.push([name, ...args]), query),
    }
  )
  return { query, calls }
}

beforeEach(() => {
  mockRpc.mockReset()
  mockFrom.mockReset()
  mockFetchAllRows.mockReset()
})

describe('fetchWhatsHere', () => {
  it('has amounts in cents, and what each line of a file became', async () => {
    const bill = { id: 'b1', title: 'Dinner', note: null, created_at: '2026-03-05', paid_by: 'a', items: [{ total_price: '10.10' }, { total_price: 20.2 }] }
    const payment = { id: 'p1', from_member: 'a', to_member: 'b', amount: '5.55', created_at: '2026-03-06' }
    const entries = [
      { entry_key: 'k1', bill_id: 'b1', payment_id: null },
      { entry_key: 'k2', bill_id: null, payment_id: 'p1' },
    ]
    const rows = { bills: [bill], payments: [payment], import_entries: entries }
    mockFrom.mockImplementation((name) => Object.assign(table().query, { tableName: name }))
    let asked = 0
    mockFetchAllRows.mockImplementation(async () => Object.values(rows)[asked++])

    const here = await fetchWhatsHere('g1')
    expect(here.bills).toEqual([{ id: 'b1', title: 'Dinner', note: null, at: '2026-03-05', payer: 'a', total: 3030 }])
    expect(here.payments).toEqual([{ id: 'p1', from: 'a', to: 'b', amount: 555, at: '2026-03-06' }])
    expect(here.byKey.get('k1')).toBe(here.bills[0])
    expect(here.byKey.get('k2')).toBe(here.payments[0])
  })
})

describe('a payment that was a bill', () => {
  it('is in both lists, as the file has it and as it is now', async () => {
    const payment = { id: 'p1', from_member: 'a', to_member: 'b', amount: '5.55', created_at: '2026-03-06', turned_bills: { title: 'Debt', note: 'Imported from Splitwise (General)' } }
    const answers = [[], [payment], []]
    mockFrom.mockImplementation(() => table().query)
    mockFetchAllRows.mockImplementation(async () => answers.shift())
    const here = await fetchWhatsHere('g1')
    expect(here.payments).toEqual([
      { id: 'p1', from: 'a', to: 'b', amount: 555, at: '2026-03-06', title: 'Debt', note: 'Imported from Splitwise (General)', payer: 'a', total: 555 },
    ])
    expect(here.bills).toHaveLength(1)
    expect(here.bills[0]).toBe(here.payments[0])
  })
})

describe('fetchLastImport', () => {
  it('is the last one with something left of it', async () => {
    const { query, calls } = table({ data: [{ id: 'i1', created_by: 'u1', created_at: 'then', bill_count: 3, payment_count: 1 }], error: null })
    mockFrom.mockReturnValue(query)
    expect(await fetchLastImport('g1')).toEqual({ id: 'i1', createdBy: 'u1', at: 'then', bills: 3, payments: 1 })
    expect(calls).toContainEqual(['eq', 'group_id', 'g1'])
    expect(calls).toContainEqual(['order', 'created_at', { ascending: false }])
  })

  it('is null when there is none', async () => {
    mockFrom.mockReturnValue(table({ data: [], error: null }).query)
    expect(await fetchLastImport('g1')).toBeNull()
  })
})

describe('adding and taking back', () => {
  it('passes the request on as it is', async () => {
    mockRpc.mockResolvedValue({ error: null })
    const request = { target_group_id: 'g1' }
    await addImport(request)
    expect(mockRpc).toHaveBeenCalledWith('add_import', request)
  })

  it('says what went wrong', async () => {
    mockRpc.mockResolvedValue({ error: new Error('There is nothing to add') })
    await expect(addImport({})).rejects.toThrow('There is nothing to add')
    await expect(undoImport('i1')).rejects.toThrow('There is nothing to add')
  })

  it('takes back what is gone already without a word', async () => {
    mockRpc.mockResolvedValue({ error: new Error('Import not found') })
    mockFrom.mockReturnValue(table({ data: { id: 'g1' }, error: null }).query)
    await expect(undoImport('i1', 'g1')).resolves.toBeUndefined()
    expect(mockRpc).toHaveBeenCalledWith('undo_import', { target_import_id: 'i1' })
  })

  it('doesn’t say it’s gone when it’s the group that can’t be seen', async () => {
    mockRpc.mockResolvedValue({ error: new Error('Import not found') })
    mockFrom.mockReturnValueOnce(table({ data: null, error: null }).query)
    await expect(undoImport('i1', 'g1')).rejects.toThrow('not in this group any more')
    mockFrom.mockReturnValueOnce(table({ data: null, error: new Error('Failed to fetch') }).query)
    await expect(undoImport('i1', 'g1')).rejects.toThrow('Failed to fetch')
  })
})
