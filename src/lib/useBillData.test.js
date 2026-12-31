import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { useBillData } from './useBillData'
import { billViewCache } from './billViewCache'
import { groupViewCache } from './groupViewCache'

const {
  mockFrom,
  mockChannel,
  mockRemoveChannel,
  mockFetchAllGroupMembers,
  mockFetchCategories,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
  mockFetchCategories: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: mockFrom,
    channel: mockChannel,
    removeChannel: mockRemoveChannel,
  },
}))
vi.mock('./members', () => ({
  fetchAllGroupMembers: mockFetchAllGroupMembers,
}))
vi.mock('./categories', () => ({
  fetchCategories: mockFetchCategories,
}))

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const GROUP_1 = { id: 'group-1', name: 'Trip 1', is_personal: false }
const GROUP_2 = { id: 'group-2', name: 'Trip 2', is_personal: true }

const MEMBERS_1 = [{ id: 'm1', name: 'Alice', active: true, isGuest: false }]
const MEMBERS_2 = [{ id: 'm2', name: 'Bob', active: true, isGuest: false }]

const CATS_1 = [{ id: 'c1', name: 'Food' }]
const CATS_2 = [{ id: 'c2', name: 'Travel' }]

const BILL_1 = {
  id: 'bill-1',
  title: 'First dinner',
  paid_by: 'm1',
  category_id: null,
  default_buyer_ids: null,
  created_at: '2026-09-20T18:00:00Z',
  bill_payers: [{ member_id: 'm1', amount: 30 }],
}
const BILL_2 = {
  id: 'bill-2',
  title: 'Second lunch',
  paid_by: 'm2',
  category_id: 'c2',
  default_buyer_ids: null,
  created_at: '2026-09-21T12:00:00Z',
  bill_payers: [],
}

const ITEMS_1 = [
  { id: 'item-1', name: 'Pasta', unit_price: '30.00', quantity: '1', total_price: '30.00', category_id: null, item_shares: [] },
]
const ITEMS_2 = [
  { id: 'item-2', name: 'Salad', unit_price: '12.00', quantity: '1', total_price: '12.00', category_id: null, item_shares: [] },
]

let groupHandlers
let billHandlers
let itemsHandlers
let memberHandlers
let categoryHandlers

function makeChain(resolveFn) {
  const filters = {}
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: (col, val) => {
      filters[col] = val
      return chain
    },
    single: () => chain,
    then: (resolve, reject) => Promise.resolve(resolveFn(filters)).then(resolve, reject),
  }
  return chain
}

function makeChannel() {
  const ch = {
    on: vi.fn(() => ch),
    subscribe: vi.fn(() => ch),
  }
  return ch
}

function wrapper({ children }) {
  return createElement(MemoryRouter, { initialEntries: ['/groups/group-1/bills/bill-1'] }, children)
}

beforeEach(() => {
  billViewCache.clear()
  groupViewCache.clear()
  groupHandlers = {
    'group-1': () => Promise.resolve({ data: GROUP_1, error: null }),
    'group-2': () => Promise.resolve({ data: GROUP_2, error: null }),
  }
  billHandlers = {
    'bill-1': () => Promise.resolve({ data: structuredClone(BILL_1), error: null }),
    'bill-2': () => Promise.resolve({ data: structuredClone(BILL_2), error: null }),
  }
  itemsHandlers = {
    'bill-1': () => Promise.resolve({ data: structuredClone(ITEMS_1), error: null }),
    'bill-2': () => Promise.resolve({ data: structuredClone(ITEMS_2), error: null }),
  }
  memberHandlers = {
    'group-1': () => Promise.resolve(MEMBERS_1),
    'group-2': () => Promise.resolve(MEMBERS_2),
  }
  categoryHandlers = {
    'group-1': () => Promise.resolve(CATS_1),
    'group-2': () => Promise.resolve(CATS_2),
  }

  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'groups') return makeChain((f) => groupHandlers[f.id]())
    if (table === 'bills') return makeChain((f) => billHandlers[f.id]())
    if (table === 'items') return makeChain((f) => itemsHandlers[f.bill_id]())
    return makeChain(() => Promise.resolve({ data: [], error: null }))
  })
  mockFetchAllGroupMembers.mockReset().mockImplementation((gid) => memberHandlers[gid]())
  mockFetchCategories.mockReset().mockImplementation((gid) => categoryHandlers[gid]())
  mockChannel.mockReset().mockImplementation(() => makeChannel())
  mockRemoveChannel.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useBillData — stale ID & unmount async guards', () => {
  it('loads bill, payers, items, group, members, and categories in the normal case', async () => {
    const { result } = renderHook(({ groupId, billId }) => useBillData({ groupId, billId }), {
      initialProps: { groupId: 'group-1', billId: 'bill-1' },
      wrapper,
    })

    await waitFor(() => {
      expect(result.current.bill?.id).toBe('bill-1')
      expect(result.current.itemsStatus).toBe('ready')
      expect(result.current.items).toHaveLength(1)
      expect(result.current.group?.id).toBe('group-1')
      expect(result.current.allMembers).toEqual(MEMBERS_1)
      expect(result.current.categories).toEqual(CATS_1)
    })
    expect(result.current.error).toBeNull()
  })

  it('ignores late bill-1 data and items after switching to bill-2', async () => {
    const bill1Gate = deferred()
    const items1Gate = deferred()
    billHandlers['bill-1'] = () => bill1Gate.promise
    itemsHandlers['bill-1'] = () => items1Gate.promise

    const { result, rerender } = renderHook(({ groupId, billId }) => useBillData({ groupId, billId }), {
      initialProps: { groupId: 'group-1', billId: 'bill-1' },
      wrapper,
    })

    // Switch to bill-2 before bill-1 resolves
    rerender({ groupId: 'group-1', billId: 'bill-2' })

    await waitFor(() => {
      expect(result.current.bill?.id).toBe('bill-2')
      expect(result.current.itemsStatus).toBe('ready')
      expect(result.current.items.map((i) => i.id)).toEqual(['item-2'])
    })

    // Late bill-1 responses arrive now — must be dropped
    await act(async () => {
      bill1Gate.resolve({ data: structuredClone(BILL_1), error: null })
      items1Gate.resolve({ data: structuredClone(ITEMS_1), error: null })
      await Promise.resolve()
    })

    expect(result.current.bill?.id).toBe('bill-2')
    expect(result.current.billPayers).toEqual([])
    expect(result.current.items.map((i) => i.id)).toEqual(['item-2'])
    expect(result.current.itemsStatus).toBe('ready')
    expect(result.current.error).toBeNull()
  })

  it('ignores late bill-1 errors after switching to bill-2', async () => {
    const bill1Gate = deferred()
    const items1Gate = deferred()
    billHandlers['bill-1'] = () => bill1Gate.promise
    itemsHandlers['bill-1'] = () => items1Gate.promise

    const { result, rerender } = renderHook(({ groupId, billId }) => useBillData({ groupId, billId }), {
      initialProps: { groupId: 'group-1', billId: 'bill-1' },
      wrapper,
    })

    rerender({ groupId: 'group-1', billId: 'bill-2' })

    await waitFor(() => {
      expect(result.current.bill?.id).toBe('bill-2')
      expect(result.current.itemsStatus).toBe('ready')
    })

    // Stale bill-1 queries fail
    await act(async () => {
      bill1Gate.resolve({ data: null, error: { message: 'Old bill load failed' } })
      items1Gate.resolve({ data: null, error: { message: 'Old items load failed' } })
      await Promise.resolve()
    })

    expect(result.current.bill?.id).toBe('bill-2')
    expect(result.current.itemsStatus).toBe('ready')
    expect(result.current.error).toBeNull()
  })

  it('drops stale bill-1 header and error responses even when items are not held pending', async () => {
    const bill1Gate = deferred()
    billHandlers['bill-1'] = () => bill1Gate.promise

    const { result, rerender } = renderHook(({ groupId, billId }) => useBillData({ groupId, billId }), {
      initialProps: { groupId: 'group-1', billId: 'bill-1' },
      wrapper,
    })

    rerender({ groupId: 'group-1', billId: 'bill-2' })

    await waitFor(() => {
      expect(result.current.bill?.id).toBe('bill-2')
      expect(result.current.itemsStatus).toBe('ready')
      expect(result.current.items.map((i) => i.id)).toEqual(['item-2'])
    })

    await act(async () => {
      bill1Gate.resolve({ data: structuredClone(BILL_1), error: null })
      await Promise.resolve()
    })

    expect(result.current.bill?.id).toBe('bill-2')
    expect(result.current.billPayers).toEqual([])
    expect(result.current.error).toBeNull()
  })

  it('ignores late group-1 metadata (group, members, categories, errors) after switching to group-2', async () => {
    const g1Gate = deferred()
    const m1Gate = deferred()
    const c1Gate = deferred()
    groupHandlers['group-1'] = () => g1Gate.promise
    memberHandlers['group-1'] = () => m1Gate.promise
    categoryHandlers['group-1'] = () => c1Gate.promise

    const { result, rerender } = renderHook(({ groupId, billId }) => useBillData({ groupId, billId }), {
      initialProps: { groupId: 'group-1', billId: 'bill-1' },
      wrapper,
    })

    rerender({ groupId: 'group-2', billId: 'bill-2' })

    await waitFor(() => {
      expect(result.current.group?.id).toBe('group-2')
      expect(result.current.allMembers).toEqual(MEMBERS_2)
      expect(result.current.categories).toEqual(CATS_2)
      expect(result.current.bill?.id).toBe('bill-2')
    })

    await act(async () => {
      g1Gate.resolve({ data: GROUP_1, error: null })
      m1Gate.reject(new Error('Stale group-1 members error'))
      c1Gate.resolve(CATS_1)
      await Promise.resolve()
    })

    expect(result.current.group?.id).toBe('group-2')
    expect(result.current.allMembers).toEqual(MEMBERS_2)
    expect(result.current.categories).toEqual(CATS_2)
    expect(result.current.error).toBeNull()
  })

  it('ignores a stale refreshItems() response from bill-1 after switching to bill-2', async () => {
    const { result, rerender } = renderHook(({ groupId, billId }) => useBillData({ groupId, billId }), {
      initialProps: { groupId: 'group-1', billId: 'bill-1' },
      wrapper,
    })

    await waitFor(() => expect(result.current.items.map((i) => i.id)).toEqual(['item-1']))

    // Trigger refreshItems while on bill-1, holding its network response
    const refreshGate = deferred()
    itemsHandlers['bill-1'] = () => refreshGate.promise
    act(() => {
      result.current.refreshItems()
    })

    // Switch to bill-2 before bill-1's refreshItems resolves
    rerender({ groupId: 'group-1', billId: 'bill-2' })
    await waitFor(() => expect(result.current.items.map((i) => i.id)).toEqual(['item-2']))

    // Now bill-1's refreshItems resolves — must NOT overwrite bill-2's items
    await act(async () => {
      refreshGate.resolve({ data: structuredClone(ITEMS_1), error: null })
      await Promise.resolve()
    })

    expect(result.current.items.map((i) => i.id)).toEqual(['item-2'])
  })

  it('does not throw or leak updates when unmounted while fetches are still in flight', async () => {
    const g1Gate = deferred()
    const b1Gate = deferred()
    const i1Gate = deferred()
    const m1Gate = deferred()
    const c1Gate = deferred()

    groupHandlers['group-1'] = () => g1Gate.promise
    billHandlers['bill-1'] = () => b1Gate.promise
    itemsHandlers['bill-1'] = () => i1Gate.promise
    memberHandlers['group-1'] = () => m1Gate.promise
    categoryHandlers['group-1'] = () => c1Gate.promise

    const { unmount } = renderHook(() => useBillData({ groupId: 'group-1', billId: 'bill-1' }), { wrapper })
    unmount()

    await act(async () => {
      g1Gate.resolve({ data: GROUP_1, error: null })
      b1Gate.resolve({ data: structuredClone(BILL_1), error: null })
      i1Gate.resolve({ data: structuredClone(ITEMS_1), error: null })
      m1Gate.reject(new Error('late rejection'))
      c1Gate.reject(new Error('late category rejection'))
      await Promise.resolve()
    })

    expect(mockRemoveChannel).toHaveBeenCalled()
  })

  it("clears the previous group's members and categories as soon as the group changes", async () => {
    const { result, rerender } = renderHook(({ groupId, billId }) => useBillData({ groupId, billId }), {
      initialProps: { groupId: 'group-1', billId: 'bill-1' },
      wrapper,
    })
    await waitFor(() => expect(result.current.group?.id).toBe('group-1'))

    const g2 = deferred()
    groupHandlers['group-2'] = () => g2.promise
    rerender({ groupId: 'group-2', billId: 'bill-2' })
    expect(result.current.group).toBeNull()
    expect(result.current.allMembers).toEqual([])
    expect(result.current.categories).toEqual([])

    await act(async () => g2.resolve({ data: GROUP_2, error: null }))
    await waitFor(() => expect(result.current.group?.id).toBe('group-2'))
    expect(result.current.allMembers).toEqual(MEMBERS_2)
  })

  it("doesn't reload over a change to the bill that's still being saved", async () => {
    const { result } = renderHook(() => useBillData({ groupId: 'group-1', billId: 'bill-1' }), { wrapper })
    await waitFor(() => expect(result.current.confirmed).toBe(true))
    billHandlers['bill-1'] = () => Promise.resolve({ data: { ...BILL_1, title: 'From the server', bill_payers: [] }, error: null })
    result.current.billWritesPendingRef.current = 1
    act(() => result.current.setBill((b) => ({ ...b, title: 'Just typed' })))
    await act(async () => result.current.refreshBill())
    expect(result.current.bill.title).toBe('Just typed')
    expect(result.current.billPayers).toEqual(BILL_1.bill_payers)

    result.current.billWritesPendingRef.current = 0
    await act(async () => result.current.refreshBill())
    await waitFor(() => expect(result.current.bill.title).toBe('From the server'))
    expect(result.current.billPayers).toEqual([])
  })

  it('shows what somebody else changes on the bill, as it happens', async () => {
    const channel = makeChannel()
    mockChannel.mockImplementation(() => channel)
    const { result } = renderHook(() => useBillData({ groupId: 'group-1', billId: 'bill-1' }), { wrapper })
    await waitFor(() => expect(result.current.confirmed).toBe(true))
    const [, options, billChanged] = channel.on.mock.calls.find(([, on]) => on.table === 'bills')
    expect(options.filter).toBe('id=eq.bill-1')

    const load = vi.fn(() => Promise.resolve({ data: { ...BILL_1, title: 'Renamed', category_id: 'c1' }, error: null }))
    billHandlers['bill-1'] = load
    // Deletes come for every bill, whatever the filter.
    act(() => billChanged({ eventType: 'DELETE', old: { id: 'bill-2' } }))
    await act(() => new Promise((resolve) => setTimeout(resolve, 350)))
    expect(load).not.toHaveBeenCalled()

    act(() => billChanged({ eventType: 'UPDATE', new: { id: 'bill-1' } }))
    await waitFor(() => expect(result.current.bill).toMatchObject({ title: 'Renamed', category_id: 'c1' }))
  })

  it.each([
    [null, 'This bill was deleted.'],
    // Asked to turn it into a payment, and never heard back.
    ['asked', 'This bill is a payment now.'],
    ['now', undefined],
  ])('leaves for the group once the bill is gone (letting go: %s)', async (letting, notice) => {
    const { result } = renderHook(() => ({ data: useBillData({ groupId: 'group-1', billId: 'bill-1' }), at: useLocation() }), { wrapper })
    await waitFor(() => expect(result.current.data.confirmed).toBe(true))
    billHandlers['bill-1'] = () => Promise.resolve({ data: null, error: { code: 'PGRST116', message: 'no rows' } })
    result.current.data.lettingGoRef.current = letting
    await act(async () => result.current.data.refreshBill())
    await act(async () => {})
    expect(result.current.at.state?.notice).toBe(notice)
  })

  it('keeps the group data when only the bill changes', async () => {
    const { result, rerender } = renderHook(({ groupId, billId }) => useBillData({ groupId, billId }), {
      initialProps: { groupId: 'group-1', billId: 'bill-1' },
      wrapper,
    })
    await waitFor(() => expect(result.current.allMembers).toEqual(MEMBERS_1))
    const g1 = deferred()
    groupHandlers['group-1'] = () => g1.promise
    rerender({ groupId: 'group-1', billId: 'bill-2' })
    expect(result.current.allMembers).toEqual(MEMBERS_1)
    await act(async () => g1.resolve({ data: GROUP_1, error: null }))
  })
})

describe('useBillData — a bill first opened from its group\'s list', () => {
  const LISTED = { ...BILL_1, items: [{ id: 'item-1', total_price: 30 }, { id: 'item-9', total_price: 12.5 }] }
  const open = () => renderHook(() => useBillData({ groupId: 'group-1', billId: 'bill-1' }), { wrapper })

  it('starts from what the list knew: the bill itself, and what its items cost, for how much', async () => {
    groupViewCache.set('group-1', { group: GROUP_1, bills: [LISTED], allMembers: MEMBERS_1, categories: CATS_1 })
    const { result } = open()
    // Before any request resolves.
    expect(result.current.bill.title).toBe('First dinner')
    expect(result.current.group).toEqual(GROUP_1)
    expect(result.current.expected).toEqual({
      items: [
        { id: 0, total_price: 30, item_shares: [] },
        { id: 1, total_price: 12.5, item_shares: [] },
      ],
      total: 42.5,
    })
    expect(result.current.itemsStatus).toBe('loading')
    await waitFor(() => expect(result.current.itemsStatus).toBe('ready'))
    expect(result.current.items.map((i) => i.name)).toEqual(['Pasta'])
  })

  it('knows nothing of a bill the list does not have', async () => {
    groupViewCache.set('group-1', { group: GROUP_1, bills: [], allMembers: MEMBERS_1, categories: CATS_1 })
    const { result } = open()
    expect(result.current.bill).toBeNull()
    expect(result.current.expected).toBeNull()
    await waitFor(() => expect(result.current.bill?.title).toBe('First dinner'))
  })
  it('is not to be edited, or kept as loaded, until the bill itself is here', async () => {
    const gate = deferred()
    billHandlers['bill-1'] = () => gate.promise
    groupViewCache.set('group-1', {
      group: GROUP_1,
      bills: [{ ...BILL_1, title: 'Old name', items: [] }],
      allMembers: MEMBERS_1,
      categories: CATS_1,
    })
    const { result } = open()
    await waitFor(() => expect(result.current.itemsStatus).toBe('ready'))
    expect(result.current.bill.title).toBe('Old name')
    expect(result.current.confirmed).toBe(false)
    expect(billViewCache.get('group-1:bill-1')).toBeFalsy()

    await act(async () => gate.resolve({ data: structuredClone(BILL_1), error: null }))
    await waitFor(() => expect(result.current.confirmed).toBe(true))
    expect(result.current.bill.title).toBe('First dinner')
    expect(billViewCache.get('group-1:bill-1').bill.title).toBe('First dinner')
  })

  it('stays not to be edited when only the bill has been reloaded, until its group and members are here too', async () => {
    const channel = makeChannel()
    mockChannel.mockImplementation(() => channel)
    memberHandlers['group-1'] = () => Promise.reject(new Error('no signal'))
    groupViewCache.set('group-1', { group: GROUP_1, bills: [{ ...BILL_1, items: [] }], allMembers: [], categories: [] })
    const { result } = open()
    await waitFor(() => expect(result.current.error).toBeTruthy())
    const payersChanged = channel.on.mock.calls.find(([, on]) => on.table === 'bill_payers')[2]

    // Someone changes who paid, while the members still can't be loaded.
    const loads = mockFetchAllGroupMembers.mock.calls.length
    await act(async () => payersChanged({}))
    await waitFor(() => expect(mockFetchAllGroupMembers.mock.calls.length).toBeGreaterThan(loads))
    await act(async () => {})
    expect(result.current.confirmed).toBe(false)
    expect(billViewCache.get('group-1:bill-1')).toBeFalsy()

    memberHandlers['group-1'] = () => Promise.resolve(MEMBERS_1)
    await act(async () => payersChanged({}))
    await waitFor(() => expect(result.current.confirmed).toBe(true))
    expect(result.current.allMembers).toEqual(MEMBERS_1)
    expect(result.current.error).toBeNull()
  })
})
