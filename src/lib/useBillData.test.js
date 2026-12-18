import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

// Deferred responses per (kind, bill), so a test decides which lands when.
const { pending, mockNavigate } = vi.hoisted(() => ({ pending: {}, mockNavigate: vi.fn() }))

function defer(key) {
  let resolve
  const promise = new Promise((res) => (resolve = res))
  ;(pending[key] ||= []).push(resolve)
  return promise
}

vi.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }))
vi.mock('../supabaseClient', () => {
  const channel = { on: () => channel, subscribe: () => channel }
  return {
    supabase: {
      from: (table) => ({
        select: () => ({
          eq: (_col, id) => ({
            single: () => defer(`${table}:${id}`),
            order: () => defer(`items:${id}`),
          }),
        }),
      }),
      channel: () => channel,
      removeChannel: vi.fn(),
    },
  }
})
vi.mock('./members', () => ({ fetchAllGroupMembers: () => Promise.resolve([]) }))
vi.mock('./categories', () => ({ fetchCategories: () => Promise.resolve([]) }))
vi.mock('./realtimeResync', () => ({ useResync: () => {}, resyncOnRejoin: () => () => {} }))

import { useBillData } from './useBillData'

function settle(key, value) {
  return act(async () => {
    for (const resolve of (pending[key] || []).splice(0)) resolve(value)
  })
}

async function loadBill(billId) {
  await settle('groups:g1', { data: { is_personal: false }, error: null })
  await settle(`bills:${billId}`, { data: { id: billId, title: billId, bill_payers: [] }, error: null })
  await settle(`items:${billId}`, { data: [{ id: `item-${billId}`, item_shares: [] }], error: null })
}

describe('useBillData', () => {
  beforeEach(() => {
    for (const key of Object.keys(pending)) delete pending[key]
  })

  it("clears the previous bill on switching and ignores its late responses", async () => {
    const { result, rerender } = renderHook(({ billId }) => useBillData({ groupId: 'g1', billId }), {
      initialProps: { billId: 'b1' },
    })
    await loadBill('b1')
    await waitFor(() => expect(result.current.bill?.id).toBe('b1'))
    act(() => result.current.refreshItems())
    expect(pending['items:b1']).toHaveLength(1)

    rerender({ billId: 'b2' })
    expect(result.current.bill).toBeNull()
    expect(result.current.items).toEqual([])
    expect(result.current.itemsStatus).toBe('loading')

    // A refresh for b1 that was still in flight resolves late — ignored.
    await settle('items:b1', { data: [{ id: 'stale', item_shares: [] }], error: null })
    expect(result.current.items).toEqual([])

    await loadBill('b2')
    await waitFor(() => expect(result.current.bill?.id).toBe('b2'))
    expect(result.current.items.map((i) => i.id)).toEqual(['item-b2'])
  })
})
