import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { clearAllOfflineData, putOutboxEntry, readOutboxEntries, setActiveOfflineUser } from './offlineDb'
import {
  OFFLINE_WIPED_NOTICE_KEY,
  classifySyncError,
  clearOutboxMemoryState,
  computeBackoffMs,
  discardOutboxDraft,
  enqueueBillDraft,
  enqueuePaymentDraft,
  getOutboxSnapshot,
  hydrateOutboxForUser,
  markOfflineDraftsWipedNotice,
  retryOutboxDraft,
  subscribeOutboxSynced,
  syncOutboxForUser,
  takeOfflineDraftsWipedNotice,
  updateOutboxDraft,
} from './offlineOutbox'

const originalIndexedDb = globalThis.indexedDB

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser('user-a')
  clearOutboxMemoryState()
  sessionStorage.clear()
})

afterEach(async () => {
  await clearAllOfflineData()
  clearOutboxMemoryState()
  setActiveOfflineUser(null)
  globalThis.indexedDB = originalIndexedDb
})

describe('offlineOutbox', () => {
  it('enqueues, updates, retries, and discards bill & payment drafts with validation', async () => {
    expect((await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: '   ' })).ok).toBe(false)
    expect(
      (await enqueuePaymentDraft({ userId: 'user-a', groupId: 'g1', fromMember: 'm1', toMember: 'm1', amount: 10 })).ok
    ).toBe(false)
    expect(
      (await enqueuePaymentDraft({ userId: 'user-a', groupId: 'g1', fromMember: 'm1', toMember: 'm2', amount: 0 })).ok
    ).toBe(false)

    const billRes = await enqueueBillDraft({
      userId: 'user-a',
      groupId: 'g1',
      title: '  Groceries  ',
      amount: 14.556,
      note: 'Corner shop',
      paidBy: 'm1',
      categoryId: 'cat-1',
      buyerIds: ['m1', 'm2', 'm1'],
      createdAt: '2026-12-20T10:00:00.000Z',
    })
    expect(billRes.ok).toBe(true)
    expect(billRes.entry.payload.title).toBe('Groceries')
    expect(billRes.entry.payload.amount).toBe(14.56)
    expect(billRes.entry.payload.buyerIds).toEqual(['m1', 'm2'])
    expect(billRes.entry.payload.itemId).toBeTruthy()

    const payRes = await enqueuePaymentDraft({
      userId: 'user-a',
      groupId: 'g1',
      fromMember: 'm2',
      toMember: 'm1',
      amount: 7.25,
      createdAt: '2026-12-20T10:05:00.000Z',
    })
    expect(payRes.ok).toBe(true)
    expect(getOutboxSnapshot().entries).toHaveLength(2)

    const editRes = await updateOutboxDraft('user-a', billRes.entry.id, {
      title: 'Supermarket',
      amount: null,
      categoryId: null,
    })
    expect(editRes.ok).toBe(true)
    expect(editRes.entry.payload.title).toBe('Supermarket')
    expect(editRes.entry.payload.amount).toBeNull()
    expect(editRes.entry.payload.itemId).toBeNull()

    await discardOutboxDraft('user-a', payRes.entry.id)
    expect(getOutboxSnapshot().entries).toHaveLength(1)
  })

  it('fails loudly when IndexedDB storage is unavailable', async () => {
    globalThis.indexedDB = undefined
    const billRes = await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'Offline coffee', amount: 3.5 })
    expect(billRes.ok).toBe(false)
    expect(billRes.error).toMatch(/storage/i)

    const payRes = await enqueuePaymentDraft({
      userId: 'user-a',
      groupId: 'g1',
      fromMember: 'm1',
      toMember: 'm2',
      amount: 10,
    })
    expect(payRes.ok).toBe(false)
    expect(payRes.error).toMatch(/storage/i)
  })

  it('replays drafts FIFO via atomic RPCs, notifies synced groups, and removes synced records', async () => {
    const b1 = await enqueueBillDraft({
      userId: 'user-a',
      groupId: 'g1',
      title: 'Lunch',
      amount: 18,
      paidBy: 'm1',
      buyerIds: ['m1', 'm2'],
      createdAt: '2026-12-20T10:00:00.000Z',
    })
    const p1 = await enqueuePaymentDraft({
      userId: 'user-a',
      groupId: 'g1',
      fromMember: 'm2',
      toMember: 'm1',
      amount: 9,
      createdAt: '2026-12-20T10:05:00.000Z',
    })

    const calls = []
    const mockSupabase = {
      rpc: vi.fn(async (name, args) => {
        calls.push({ name, args })
        return { data: { id: args.p_id, created: true }, error: null }
      }),
    }
    const syncedListener = vi.fn()
    const unsub = subscribeOutboxSynced(syncedListener)

    const res = await syncOutboxForUser('user-a', mockSupabase)
    unsub()

    expect(res).toEqual({ synced: 2, failed: 0, pending: 0, syncedGroupIds: ['g1'] })
    expect(calls.map((c) => c.name)).toEqual(['create_bill_draft', 'create_payment_draft'])
    expect(calls[0].args.p_id).toBe(b1.entry.id)
    expect(calls[0].args.p_item_id).toBe(b1.entry.payload.itemId)
    expect(calls[1].args.p_id).toBe(p1.entry.id)
    expect(syncedListener).toHaveBeenCalledWith(['g1'])
    expect(await readOutboxEntries('user-a')).toEqual([])
  })

  it('backs off on transient errors and quarantines permanent errors with category_missing recovery', async () => {
    const b1 = await enqueueBillDraft({
      userId: 'user-a',
      groupId: 'g1',
      title: 'Dinner',
      amount: 30,
      paidBy: 'm1',
      categoryId: 'deleted-cat',
      buyerIds: ['m1'],
      createdAt: '2026-12-20T10:00:00.000Z',
    })

    const netSupabase = {
      rpc: vi.fn(async () => ({ data: null, error: { message: 'Failed to fetch', status: 0 } })),
    }
    const t0 = 1_000_000
    const r1 = await syncOutboxForUser('user-a', netSupabase, { nowMs: t0 })
    expect(r1).toEqual({ synced: 0, failed: 0, pending: 1, syncedGroupIds: [] })
    const afterTransient = (await readOutboxEntries('user-a'))[0]
    expect(afterTransient.status).toBe('pending')
    expect(afterTransient.attempts).toBe(1)
    expect(afterTransient.nextRetryAt).toBe(t0 + computeBackoffMs(1))

    // Before backoff expires, non-forced sync skips it
    netSupabase.rpc.mockClear()
    await syncOutboxForUser('user-a', netSupabase, { nowMs: t0 + 500 })
    expect(netSupabase.rpc).not.toHaveBeenCalled()

    // Permanent category_missing error stops retrying and flags Needs attention
    const catErrSupabase = {
      rpc: vi.fn(async () => ({
        data: null,
        error: { code: '23503', details: 'category_missing', message: 'Category not found in group' },
      })),
    }
    const r2 = await syncOutboxForUser('user-a', catErrSupabase, { nowMs: t0 + 10_000 })
    expect(r2).toEqual({ synced: 0, failed: 1, pending: 0, syncedGroupIds: [] })
    const failedEntry = (await readOutboxEntries('user-a'))[0]
    expect(failedEntry.status).toBe('failed')
    expect(failedEntry.lastErrorCode).toBe('category_missing')

    // Save as Uncategorized & retry resets categoryId and status
    await retryOutboxDraft('user-a', b1.entry.id, { clearCategory: true })
    const resetEntry = (await readOutboxEntries('user-a'))[0]
    expect(resetEntry.status).toBe('pending')
    expect(resetEntry.payload.categoryId).toBeNull()

    const okSupabase = {
      rpc: vi.fn(async () => ({ data: { id: b1.entry.id, created: true }, error: null })),
    }
    const r3 = await syncOutboxForUser('user-a', okSupabase, { nowMs: t0 + 11_000 })
    expect(r3.synced).toBe(1)
    expect(okSupabase.rpc.mock.calls[0][1].p_category_id).toBeNull()
  })

  it('recovers stale syncing entries on hydration and isolates users', async () => {
    await putOutboxEntry({
      id: 'stuck-1',
      userId: 'user-a',
      groupId: 'g1',
      type: 'create_bill',
      payload: { title: 'Stuck', amount: 5 },
      status: 'syncing',
      attempts: 0,
      createdAt: '2026-12-20T09:00:00.000Z',
      updatedAt: 1,
    })
    await putOutboxEntry({
      id: 'other-user-1',
      userId: 'user-b',
      groupId: 'g2',
      type: 'create_bill',
      payload: { title: 'Secret', amount: 99 },
      status: 'pending',
      attempts: 0,
      createdAt: '2026-12-20T09:00:00.000Z',
      updatedAt: 1,
    })

    const recovered = await hydrateOutboxForUser('user-a')
    expect(recovered).toHaveLength(1)
    expect(recovered[0].id).toBe('stuck-1')
    expect(recovered[0].status).toBe('pending')

    // Switching to user-b never carries user-a entries
    setActiveOfflineUser('user-b')
    const userBEntries = await hydrateOutboxForUser('user-b')
    expect(userBEntries.map((e) => e.id)).toEqual(['other-user-1'])
  })

  it('classifies errors and computes bounded exponential backoff', () => {
    expect(classifySyncError({ status: 503, message: 'Service Unavailable' }).transient).toBe(true)
    expect(classifySyncError({ code: '42501', message: 'Not a member of this group' })).toMatchObject({
      transient: false,
      code: 'forbidden',
    })
    expect(classifySyncError({ code: '23503', details: 'member_missing', message: 'Payer not found' })).toMatchObject({
      transient: false,
      code: 'member_missing',
    })
    expect(classifySyncError({ code: '23505', message: 'Bill id conflict' })).toMatchObject({
      transient: false,
      code: 'conflict',
    })
    expect(computeBackoffMs(1)).toBe(2000)
    expect(computeBackoffMs(2)).toBe(5000)
    expect(computeBackoffMs(3)).toBe(15000)
    expect(computeBackoffMs(4)).toBe(60000)
    expect(computeBackoffMs(10)).toBe(300000)
  })

  it('sets and consumes the non-identifying wiped-drafts notice once', () => {
    expect(takeOfflineDraftsWipedNotice()).toBe(false)
    markOfflineDraftsWipedNotice()
    expect(sessionStorage.getItem(OFFLINE_WIPED_NOTICE_KEY)).toBe('1')
    expect(takeOfflineDraftsWipedNotice()).toBe(true)
    expect(takeOfflineDraftsWipedNotice()).toBe(false)
  })
})
