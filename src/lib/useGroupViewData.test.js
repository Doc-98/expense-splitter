import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

// Deferred fetches per group, so a test controls which response lands when.
const { pending, mockNavigate } = vi.hoisted(() => ({ pending: {}, mockNavigate: vi.fn() }))

function defer(kind, groupId) {
  let resolve, reject
  const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)))
  ;(pending[`${kind}:${groupId}`] ||= []).push({ resolve, reject })
  return promise
}

vi.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }))
vi.mock('../supabaseClient', () => {
  const channel = { on: () => channel, subscribe: () => channel }
  return {
    supabase: {
      from: () => ({
        select: () => ({ eq: (_col, id) => ({ single: () => defer('group', id) }) }),
      }),
      channel: () => channel,
      removeChannel: vi.fn(),
    },
  }
})
vi.mock('./members', () => ({ fetchAllGroupMembers: (id) => defer('members', id) }))
vi.mock('./categories', () => ({ fetchCategories: (id) => defer('categories', id) }))
vi.mock('./groupViewSnapshot', () => ({
  fetchGroupBills: (_s, id, opts) => defer(opts?.since ? 'recentBills' : 'bills', id),
  computeGroupViewSnapshot: () => ({ billPersonalTotals: {}, weekTotal: 0, monthTotal: 0 }),
}))
vi.mock('./groupBalances', () => ({ fetchGroupSettlement: (_s, id) => defer('settlement', id) }))
vi.mock('./realtimeResync', () => ({ useResync: () => {}, resyncOnRejoin: () => () => {} }))
vi.mock('./recentGroups', () => ({ recordGroupVisit: () => {} }))
vi.mock('./recurringBills', () => ({ processDueRecurringBills: () => Promise.resolve({ created: 0 }) }))

import { useGroupViewData } from './useGroupViewData'
import { groupViewCache } from './groupViewCache'
import { groupStatsCache } from './groupStatsCache'

function settle(kind, groupId, value, { fail = false } = {}) {
  const queue = pending[`${kind}:${groupId}`] || []
  return act(async () => {
    for (const p of queue.splice(0)) (fail ? p.reject : p.resolve)(value)
  })
}

async function loadFully(groupId) {
  await settle('group', groupId, { data: { id: groupId, name: `Group ${groupId}` }, error: null })
  await settle('members', groupId, [{ id: `m-${groupId}`, active: true }])
  await settle('categories', groupId, [{ id: `c-${groupId}` }])
  await settle('bills', groupId, [{ id: `bill-${groupId}` }])
  await settle('settlement', groupId, { balances: groupId })
}

describe('useGroupViewData', () => {
  beforeEach(() => {
    for (const key of Object.keys(pending)) delete pending[key]
    groupViewCache.clear()
    groupStatsCache.clear()
  })

  it('resets to empty when switching to an uncached group, and never caches A under B', async () => {
    const { result, rerender } = renderHook(({ id }) => useGroupViewData(id), { initialProps: { id: 'A' } })
    await loadFully('A')
    await waitFor(() => expect(result.current.historyComplete).toBe(true))
    expect(groupViewCache.get('A').group.id).toBe('A')

    rerender({ id: 'B' })
    expect(result.current.group).toBeNull()
    expect(result.current.bills).toBeNull()
    expect(result.current.allMembers).toEqual([])
    expect(result.current.categories).toEqual([])
    expect(result.current.settlement).toBeNull()
    expect(result.current.historyComplete).toBe(false)
    expect(groupViewCache.get('B')).toBeUndefined()
    expect(groupStatsCache.get('B')).toBeUndefined()

    await loadFully('B')
    await waitFor(() => expect(groupViewCache.get('B')?.group.id).toBe('B'))
    expect(groupViewCache.get('B').bills).toEqual([{ id: 'bill-B' }])
  })

  it("ignores a slow response for the group you've already left", async () => {
    const { result, rerender } = renderHook(({ id }) => useGroupViewData(id), { initialProps: { id: 'A' } })
    rerender({ id: 'B' })
    await loadFully('A')
    expect(result.current.group).toBeNull()
    expect(result.current.bills).toBeNull()
    await loadFully('B')
    await waitFor(() => expect(result.current.group?.id).toBe('B'))
    expect(result.current.bills).toEqual([{ id: 'bill-B' }])
    expect(groupViewCache.get('A')).toBeUndefined()
  })

  it("doesn't let a sibling loader's success wipe another loader's error", async () => {
    const { result } = renderHook(() => useGroupViewData('A'))
    await settle('members', 'A', new Error('members down'), { fail: true })
    await waitFor(() => expect(result.current.error).toMatch(/members/))
    await settle('group', 'A', { data: { id: 'A' }, error: null })
    await settle('categories', 'A', [])
    await settle('bills', 'A', [])
    await settle('settlement', 'A', {})
    expect(result.current.error).toMatch(/members/)
  })

  it("lets the page's own setError show and clear without touching loader errors", async () => {
    const { result } = renderHook(() => useGroupViewData('A'))
    await loadFully('A')
    act(() => result.current.setError('Delete failed'))
    expect(result.current.error).toBe('Delete failed')
    act(() => result.current.setError(null))
    expect(result.current.error).toBeNull()
  })
})
