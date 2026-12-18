import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useGroupViewData } from './useGroupViewData'
import { groupViewCache } from './groupViewCache'
import { groupStatsCache } from './groupStatsCache'

const {
  mockFrom,
  mockRpc,
  mockChannel,
  mockRemoveChannel,
  mockFetchAllGroupMembers,
  mockFetchCategories,
  mockProcessDue,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
  mockFetchCategories: vi.fn(),
  mockProcessDue: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: mockFrom,
    rpc: mockRpc,
    channel: mockChannel,
    removeChannel: mockRemoveChannel,
  },
}))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-me' } }),
}))
vi.mock('./members', () => ({
  fetchAllGroupMembers: mockFetchAllGroupMembers,
}))
vi.mock('./categories', () => ({
  fetchCategories: mockFetchCategories,
}))
vi.mock('./recurringBills', () => ({
  processDueRecurringBills: mockProcessDue,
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

const nowIso = () => new Date().toISOString()

const GROUP_A = { id: 'group-a', name: 'Alpine Trip', admin_id: 'm-a1', is_personal: false }
const GROUP_B = { id: 'group-b', name: 'Beach House', admin_id: 'm-b1', is_personal: false }

const MEMBERS_A = [
  { id: 'm-a1', userId: 'user-me', name: 'Alice', avatarIcon: null, isGuest: false, active: true },
  { id: 'm-a2', userId: 'user-bob', name: 'Bob', avatarIcon: null, isGuest: false, active: true },
]
const MEMBERS_B = [
  { id: 'm-b1', userId: 'user-me', name: 'Alice', avatarIcon: null, isGuest: false, active: true },
  { id: 'm-b2', userId: 'user-cara', name: 'Cara', avatarIcon: null, isGuest: false, active: true },
]

const CATS_A = [{ id: 'cat-a1', name: 'Ski passes', color: 'blue' }]
const CATS_B = [{ id: 'cat-b1', name: 'Surfboards', color: 'teal' }]

function makeBill(groupId, id, title, price, memberIds) {
  return {
    id,
    group_id: groupId,
    title,
    note: null,
    created_at: nowIso(),
    created_by: 'user-me',
    paid_by: memberIds[0],
    items: [
      {
        id: `item-${id}`,
        total_price: price,
        category_id: null,
        item_shares: memberIds.map((member_id) => ({ member_id, shares: 1 })),
      },
    ],
    bill_payers: [],
  }
}

const BILLS_A = [makeBill('group-a', 'bill-a1', 'Lift tickets', 100, ['m-a1', 'm-a2'])]
const BILLS_B = [makeBill('group-b', 'bill-b1', 'Kayak rental', 60, ['m-b1', 'm-b2'])]
const BALANCES_A = [
  { member_id: 'm-a1', balance: 50 },
  { member_id: 'm-a2', balance: -50 },
]
const BALANCES_B = [
  { member_id: 'm-b1', balance: 30 },
  { member_id: 'm-b2', balance: -30 },
]

let groupHandlers
let memberHandlers
let categoryHandlers
let billsHandlers
let balancesHandlers

function wrapper({ children }) {
  return createElement(MemoryRouter, { initialEntries: ['/groups/group-a'] }, children)
}

function makeChannel() {
  const ch = {
    on: vi.fn(() => ch),
    subscribe: vi.fn((cb) => {
      if (cb) cb('SUBSCRIBED')
      return ch
    }),
  }
  return ch
}

function setupDefaultHandlers() {
  groupHandlers = {
    'group-a': () => Promise.resolve({ data: GROUP_A, error: null }),
    'group-b': () => Promise.resolve({ data: GROUP_B, error: null }),
  }
  memberHandlers = {
    'group-a': () => Promise.resolve(MEMBERS_A),
    'group-b': () => Promise.resolve(MEMBERS_B),
  }
  categoryHandlers = {
    'group-a': () => Promise.resolve(CATS_A),
    'group-b': () => Promise.resolve(CATS_B),
  }
  billsHandlers = {
    'group-a': () => Promise.resolve({ data: structuredClone(BILLS_A), error: null }),
    'group-b': () => Promise.resolve({ data: structuredClone(BILLS_B), error: null }),
  }
  balancesHandlers = {
    'group-a': () => Promise.resolve({ data: structuredClone(BALANCES_A), error: null }),
    'group-b': () => Promise.resolve({ data: structuredClone(BALANCES_B), error: null }),
  }
}

beforeEach(() => {
  setupDefaultHandlers()
  groupViewCache.clear()
  groupStatsCache.clear()
  sessionStorage.clear()

  mockFrom.mockReset().mockImplementation((table) => {
    if (table !== 'groups') throw new Error(`unexpected table ${table}`)
    return {
      select: () => ({
        eq: (_col, id) => ({
          single: () => groupHandlers[id](),
        }),
      }),
    }
  })

  mockRpc.mockReset().mockImplementation((fn, args) => {
    const gid = args.target_group_id
    if (fn === 'get_group_bills') return billsHandlers[gid](args)
    if (fn === 'get_group_balances') return balancesHandlers[gid](args)
    throw new Error(`unexpected rpc ${fn}`)
  })

  mockFetchAllGroupMembers.mockReset().mockImplementation((gid) => memberHandlers[gid]())
  mockFetchCategories.mockReset().mockImplementation((gid) => categoryHandlers[gid]())
  mockChannel.mockReset().mockImplementation(() => makeChannel())
  mockRemoveChannel.mockReset()
  mockProcessDue.mockReset().mockResolvedValue({ created: 0 })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useGroupViewData — group-switch reset & cache isolation', () => {
  it('immediately resets state on group switch when cache misses and never writes Group A into Group B caches', async () => {
    const bGroup = deferred()
    const bMembers = deferred()
    const bCats = deferred()
    const bBills = deferred()
    const bBalances = deferred()

    groupHandlers['group-b'] = () => bGroup.promise
    memberHandlers['group-b'] = () => bMembers.promise
    categoryHandlers['group-b'] = () => bCats.promise
    billsHandlers['group-b'] = () => bBills.promise
    balancesHandlers['group-b'] = () => bBalances.promise

    const { result, rerender } = renderHook(({ gid }) => useGroupViewData(gid), {
      initialProps: { gid: 'group-a' },
      wrapper,
    })

    // Wait for Group A to finish loading completely
    await waitFor(() => {
      expect(result.current.group?.id).toBe('group-a')
      expect(result.current.historyComplete).toBe(true)
      expect(result.current.bills).toHaveLength(1)
      expect(result.current.allMembers).toHaveLength(2)
      expect(result.current.categories).toHaveLength(1)
      expect(result.current.settlement).not.toBeNull()
    })
    expect(result.current.weekTotal).toBeGreaterThan(0)
    expect(result.current.monthTotal).toBeGreaterThan(0)
    expect(groupViewCache.get('group-a')?.group?.id).toBe('group-a')
    expect(groupStatsCache.get('group-a')?.groupName).toBe('Alpine Trip')

    // Switch to Group B (cache miss, all Group B fetches still pending)
    rerender({ gid: 'group-b' })

    // State must reset immediately — no stale Group A data lingering on Group B
    expect(result.current.group).toBeNull()
    expect(result.current.allMembers).toEqual([])
    expect(result.current.categories).toEqual([])
    expect(result.current.bills).toBeNull()
    expect(result.current.settlement).toBeNull()
    expect(result.current.weekTotal).toBe(0)
    expect(result.current.monthTotal).toBe(0)
    expect(result.current.historyComplete).toBe(false)

    // Neither groupViewCache nor groupStatsCache may be poisoned with Group A under Group B's key
    expect(groupViewCache.get('group-b')).toBeUndefined()
    expect(groupStatsCache.get('group-b')).toBeUndefined()

    // Now resolve Group B
    await act(async () => {
      bGroup.resolve({ data: GROUP_B, error: null })
      bMembers.resolve(MEMBERS_B)
      bCats.resolve(CATS_B)
      bBills.resolve({ data: structuredClone(BILLS_B), error: null })
      bBalances.resolve({ data: structuredClone(BALANCES_B), error: null })
    })

    await waitFor(() => {
      expect(result.current.group?.id).toBe('group-b')
      expect(result.current.historyComplete).toBe(true)
      expect(result.current.bills?.[0]?.id).toBe('bill-b1')
    })

    expect(groupViewCache.get('group-b')?.group?.id).toBe('group-b')
    expect(groupViewCache.get('group-b')?.bills?.[0]?.id).toBe('bill-b1')
    expect(groupStatsCache.get('group-b')?.groupName).toBe('Beach House')
    expect(groupStatsCache.get('group-b')?.rawBills?.[0]?.id).toBe('bill-b1')
    // Group A cache remains intact and uncorrupted
    expect(groupViewCache.get('group-a')?.group?.id).toBe('group-a')
  })

  it('ignores stale async responses and errors from Group A after switching to Group B', async () => {
    const aGroup = deferred()
    const aMembers = deferred()
    const aCats = deferred()
    const aBills = deferred()
    const aBalances = deferred()

    groupHandlers['group-a'] = () => aGroup.promise
    memberHandlers['group-a'] = () => aMembers.promise
    categoryHandlers['group-a'] = () => aCats.promise
    billsHandlers['group-a'] = () => aBills.promise
    balancesHandlers['group-a'] = () => aBalances.promise

    const { result, rerender } = renderHook(({ gid }) => useGroupViewData(gid), {
      initialProps: { gid: 'group-a' },
      wrapper,
    })

    // Switch to Group B before Group A finishes; Group B resolves immediately
    rerender({ gid: 'group-b' })

    await waitFor(() => {
      expect(result.current.group?.id).toBe('group-b')
      expect(result.current.historyComplete).toBe(true)
      expect(result.current.bills?.[0]?.id).toBe('bill-b1')
      expect(result.current.allMembers).toEqual(MEMBERS_B)
      expect(result.current.categories).toEqual(CATS_B)
    })

    // Late Group A responses arrive — including an error!
    await act(async () => {
      aGroup.resolve({ data: GROUP_A, error: null })
      aMembers.reject(new Error('Stale Group A members error'))
      aCats.resolve(CATS_A)
      aBills.resolve({ data: structuredClone(BILLS_A), error: null })
      aBalances.resolve({ data: structuredClone(BALANCES_A), error: null })
      await Promise.resolve()
    })

    // Group B's state and caches must be completely unaffected
    expect(result.current.group?.id).toBe('group-b')
    expect(result.current.allMembers).toEqual(MEMBERS_B)
    expect(result.current.categories).toEqual(CATS_B)
    expect(result.current.bills?.map((b) => b.id)).toEqual(['bill-b1'])
    expect(result.current.error).toBeNull()
    expect(groupViewCache.get('group-b')?.group?.id).toBe('group-b')
    expect(groupStatsCache.get('group-b')?.groupName).toBe('Beach House')
  })

  it('ignores stale Group A group/members/categories responses even when bills are not held pending', async () => {
    const aGroup = deferred()
    const aMembers = deferred()
    const aCats = deferred()

    groupHandlers['group-a'] = () => aGroup.promise
    memberHandlers['group-a'] = () => aMembers.promise
    categoryHandlers['group-a'] = () => aCats.promise

    const { result, rerender } = renderHook(({ gid }) => useGroupViewData(gid), {
      initialProps: { gid: 'group-a' },
      wrapper,
    })

    rerender({ gid: 'group-b' })

    await waitFor(() => {
      expect(result.current.group?.id).toBe('group-b')
      expect(result.current.historyComplete).toBe(true)
      expect(result.current.bills?.[0]?.id).toBe('bill-b1')
    })

    await act(async () => {
      aGroup.resolve({ data: GROUP_A, error: null })
      aMembers.reject(new Error('Stale Group A members error'))
      aCats.resolve(CATS_A)
      await Promise.resolve()
    })

    expect(result.current.group?.id).toBe('group-b')
    expect(result.current.allMembers).toEqual(MEMBERS_B)
    expect(result.current.categories).toEqual(CATS_B)
    expect(result.current.error).toBeNull()
  })

  it('guards async state and cache writes after unmount', async () => {
    const aGroup = deferred()
    const aMembers = deferred()
    const aCats = deferred()
    const aBills = deferred()
    const aBalances = deferred()

    groupHandlers['group-a'] = () => aGroup.promise
    memberHandlers['group-a'] = () => aMembers.promise
    categoryHandlers['group-a'] = () => aCats.promise
    billsHandlers['group-a'] = () => aBills.promise
    balancesHandlers['group-a'] = () => aBalances.promise

    const { unmount } = renderHook(() => useGroupViewData('group-a'), { wrapper })
    unmount()

    await act(async () => {
      aGroup.resolve({ data: GROUP_A, error: null })
      aMembers.resolve(MEMBERS_A)
      aCats.resolve(CATS_A)
      aBills.resolve({ data: structuredClone(BILLS_A), error: null })
      aBalances.resolve({ data: structuredClone(BALANCES_A), error: null })
      await Promise.resolve()
    })

    expect(groupViewCache.get('group-a')).toBeUndefined()
    expect(groupStatsCache.get('group-a')).toBeUndefined()
  })
})

describe('useGroupViewData — non-clobbering concurrent errors', () => {
  it('preserves loadGroup error when sibling loaders finish successfully afterward', async () => {
    const mGate = deferred()
    const cGate = deferred()
    const bGate = deferred()
    const balGate = deferred()

    groupHandlers['group-a'] = () => Promise.resolve({ data: null, error: { message: 'Group not found' } })
    memberHandlers['group-a'] = () => mGate.promise
    categoryHandlers['group-a'] = () => cGate.promise
    billsHandlers['group-a'] = () => bGate.promise
    balancesHandlers['group-a'] = () => balGate.promise

    const { result } = renderHook(() => useGroupViewData('group-a'), { wrapper })

    await waitFor(() => expect(result.current.error).toContain('Group not found'))

    // All sibling loaders succeed AFTER loadGroup already failed
    await act(async () => {
      mGate.resolve(MEMBERS_A)
      cGate.resolve(CATS_A)
      bGate.resolve({ data: structuredClone(BILLS_A), error: null })
      balGate.resolve({ data: structuredClone(BALANCES_A), error: null })
      await Promise.resolve()
    })

    await waitFor(() => expect(result.current.historyComplete).toBe(true))
    // Group error must NOT have been wiped to null
    expect(result.current.error).toContain('Group not found')
  })

  it('preserves loadMembers error when loadGroup, loadCategories, and reloadAll succeed afterward', async () => {
    const gGate = deferred()
    const cGate = deferred()
    const bGate = deferred()
    const balGate = deferred()

    groupHandlers['group-a'] = () => gGate.promise
    memberHandlers['group-a'] = () => Promise.reject(new Error('Members unavailable'))
    categoryHandlers['group-a'] = () => cGate.promise
    billsHandlers['group-a'] = () => bGate.promise
    balancesHandlers['group-a'] = () => balGate.promise

    const { result } = renderHook(() => useGroupViewData('group-a'), { wrapper })

    await waitFor(() => expect(result.current.error).toContain('Members unavailable'))

    await act(async () => {
      gGate.resolve({ data: GROUP_A, error: null })
      cGate.resolve(CATS_A)
      bGate.resolve({ data: structuredClone(BILLS_A), error: null })
      balGate.resolve({ data: structuredClone(BALANCES_A), error: null })
      await Promise.resolve()
    })

    await waitFor(() => expect(result.current.group?.id).toBe('group-a'))
    expect(result.current.error).toContain('Members unavailable')
  })

  it('preserves loadCategories error when sibling loaders succeed afterward', async () => {
    const gGate = deferred()
    const mGate = deferred()
    const bGate = deferred()

    groupHandlers['group-a'] = () => gGate.promise
    memberHandlers['group-a'] = () => mGate.promise
    categoryHandlers['group-a'] = () => Promise.reject(new Error('Categories failed'))
    billsHandlers['group-a'] = () => bGate.promise

    const { result } = renderHook(() => useGroupViewData('group-a'), { wrapper })

    await waitFor(() => expect(result.current.error).toContain('Categories failed'))

    await act(async () => {
      gGate.resolve({ data: GROUP_A, error: null })
      mGate.resolve(MEMBERS_A)
      bGate.resolve({ data: structuredClone(BILLS_A), error: null })
      await Promise.resolve()
    })

    await waitFor(() => expect(result.current.historyComplete).toBe(true))
    expect(result.current.error).toContain('Categories failed')
  })

  it('preserves reloadAll bills error when sibling loaders succeed afterward, and clears it once reloadAll succeeds', async () => {
    const gGate = deferred()
    const mGate = deferred()
    let failBills = true

    groupHandlers['group-a'] = () => gGate.promise
    memberHandlers['group-a'] = () => mGate.promise
    billsHandlers['group-a'] = () =>
      failBills
        ? Promise.resolve({ data: null, error: { message: 'Pool exhausted' } })
        : Promise.resolve({ data: structuredClone(BILLS_A), error: null })

    const { result } = renderHook(() => useGroupViewData('group-a'), { wrapper })

    await waitFor(() => expect(result.current.error).toBeTruthy())
    const billsError = result.current.error

    await act(async () => {
      gGate.resolve({ data: GROUP_A, error: null })
      mGate.resolve(MEMBERS_A)
      await Promise.resolve()
    })

    await waitFor(() => expect(result.current.group?.id).toBe('group-a'))
    expect(result.current.error).toBe(billsError)

    // Now bills recover and reloadAll succeeds -> clears its own error slot
    failBills = false
    await act(async () => {
      await result.current.reloadAll()
    })

    await waitFor(() => expect(result.current.error).toBeNull())
  })

  it('gives setError its own page slot that overlays loader errors and reveals them again when cleared', async () => {
    categoryHandlers['group-a'] = () => Promise.reject(new Error('Categories offline'))

    const { result } = renderHook(() => useGroupViewData('group-a'), { wrapper })

    await waitFor(() => expect(result.current.error).toContain('Categories offline'))

    act(() => {
      result.current.setError('Could not delete bill')
    })
    expect(result.current.error).toBe('Could not delete bill')

    act(() => {
      result.current.setError(null)
    })
    expect(result.current.error).toContain('Categories offline')
  })

  it('clears Group A errors when switching to Group B', async () => {
    groupHandlers['group-a'] = () => Promise.resolve({ data: null, error: { message: 'Group A failed' } })

    const { result, rerender } = renderHook(({ gid }) => useGroupViewData(gid), {
      initialProps: { gid: 'group-a' },
      wrapper,
    })

    await waitFor(() => expect(result.current.error).toContain('Group A failed'))

    rerender({ gid: 'group-b' })

    await waitFor(() => {
      expect(result.current.group?.id).toBe('group-b')
      expect(result.current.error).toBeNull()
    })
  })
})

describe('useGroupViewData — subscriptions sweep', () => {
  it("doesn't let the group just left queue a full reload into the next one", async () => {
    const aSweep = deferred()
    mockProcessDue.mockImplementation((_supabase, gid) => (gid === 'group-a' ? aSweep.promise : Promise.resolve({ created: 0 })))

    const { result, rerender } = renderHook(({ groupId }) => useGroupViewData(groupId), {
      initialProps: { groupId: 'group-a' },
      wrapper,
    })
    rerender({ groupId: 'group-b' })
    await waitFor(() => expect(result.current.historyComplete).toBe(true))

    // Group A's sweep answers late, having created bills.
    await act(async () => {
      aSweep.resolve({ created: 2 })
    })

    // An edit on Group B should now refresh just that bill, not everything.
    mockRpc.mockClear()
    act(() => result.current.refreshBills(['bill-b1']))
    await waitFor(() => expect(mockRpc.mock.calls.some(([fn]) => fn === 'get_group_bills')).toBe(true))
    const billCalls = mockRpc.mock.calls.filter(([fn]) => fn === 'get_group_bills')
    expect(billCalls.every(([, args]) => args.target_group_id === 'group-b' && args.bill_ids)).toBe(true)
  })
})
