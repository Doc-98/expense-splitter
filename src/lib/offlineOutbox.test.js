import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import {
  clearAllOfflineData,
  putOutboxEntry,
  readOutboxEntries,
  readOutboxEntry,
  setActiveOfflineUser,
  updateOutboxEntry,
} from './offlineDb'
import { hydrateOfflineCachesForUser } from './offlineHydration'
import {
  OFFLINE_WIPED_NOTICE_KEY,
  OFFLINE_WIPED_NOTICE_MESSAGE,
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
  subscribeOutbox,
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
      auth: {
        getSession: vi.fn(async () => ({
          data: { session: { user: { id: 'user-a' }, access_token: 'tok' } },
          error: null,
        })),
      },
      rpc: vi.fn(async (name, args) => {
        calls.push({ name, args })
        return { data: { id: args.p_id, created: true }, error: null, status: 200 }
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

    const liveAuth = {
      getSession: vi.fn(async () => ({
        data: { session: { user: { id: 'user-a' }, access_token: 'tok' } },
        error: null,
      })),
    }
    const netSupabase = {
      auth: liveAuth,
      rpc: vi.fn(async () => ({ data: null, error: { message: 'Failed to fetch', status: 0 }, status: 0 })),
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
      auth: liveAuth,
      rpc: vi.fn(async () => ({
        data: null,
        error: { code: '23503', details: 'category_missing', message: 'Category not found in group' },
        status: 409,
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
      auth: liveAuth,
      rpc: vi.fn(async () => ({ data: { id: b1.entry.id, created: true }, error: null, status: 200 })),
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
    expect(OFFLINE_WIPED_NOTICE_KEY).toBe('spesa-offline-wiped-notice')
    expect(OFFLINE_WIPED_NOTICE_MESSAGE).toBe(
      'You were signed out. Any unsynced offline drafts were cleared from this device.'
    )
    expect(takeOfflineDraftsWipedNotice()).toBe(false)
    markOfflineDraftsWipedNotice()
    expect(sessionStorage.getItem(OFFLINE_WIPED_NOTICE_KEY)).toBe('1')
    expect(takeOfflineDraftsWipedNotice()).toBe(true)
    expect(takeOfflineDraftsWipedNotice()).toBe(false)
  })

  it('notifies subscribers, maps zero bill amount to null, keeps negative amounts, and isolates cross-user mutations', async () => {
    await hydrateOutboxForUser('user-a')
    const listener = vi.fn()
    const unsub = subscribeOutbox(listener)

    const zeroBill = await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'Zero', amount: 0, buyerIds: ['m1'] })
    expect(zeroBill.ok).toBe(true)
    expect(zeroBill.entry.payload.amount).toBeNull()
    expect(zeroBill.entry.payload.itemId).toBeNull()
    expect(zeroBill.entry.payload.buyerIds).toEqual([])

    const discount = await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'Refund', amount: -3.5, buyerIds: ['m1'] })
    expect(discount.ok).toBe(true)
    expect(discount.entry.payload.amount).toBe(-3.5)

    const p1 = await enqueuePaymentDraft({ userId: 'user-a', groupId: 'g1', fromMember: 'm1', toMember: 'm2', amount: 5 })
    const p2 = await enqueuePaymentDraft({ userId: 'user-a', groupId: 'g1', fromMember: 'm1', toMember: 'm2', amount: 5 })
    expect(p1.entry.id).not.toBe(p2.entry.id)
    expect(listener).toHaveBeenCalled()
    unsub()

    // Editing a failed draft resets error fields and status
    await updateOutboxEntry('user-a', discount.entry.id, {
      status: 'failed',
      lastError: 'bad',
      lastErrorCode: 'validation',
      nextRetryAt: 999999,
      attempts: 3,
    })
    const edited = await updateOutboxDraft('user-a', discount.entry.id, { title: 'Updated refund' })
    expect(edited.ok).toBe(true)
    const stored = await readOutboxEntry('user-a', discount.entry.id)
    expect(stored).toMatchObject({ status: 'pending', attempts: 0, nextRetryAt: null, lastError: null, lastErrorCode: null })

    // Cross-user edit/discard denied
    expect((await updateOutboxDraft('user-b', discount.entry.id, { title: 'Hijack' })).ok).toBe(false)
    await discardOutboxDraft('user-b', discount.entry.id)
    expect((await readOutboxEntry('user-a', discount.entry.id)).payload.title).toBe('Updated refund')

    // retryOutboxDraft preserves categoryId unless clearCategory is true
    const catBill = await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'Cat', categoryId: 'cat-1' })
    await updateOutboxEntry('user-a', catBill.entry.id, { status: 'failed', attempts: 2, lastError: 'x' })
    await retryOutboxDraft('user-a', catBill.entry.id)
    expect((await readOutboxEntry('user-a', catBill.entry.id)).payload.categoryId).toBe('cat-1')
  })

  it('hydrateOfflineCachesForUser also hydrates the outbox and recovers stale syncing entries', async () => {
    await putOutboxEntry({
      id: 'stuck-hyd',
      userId: 'user-a',
      groupId: 'g1',
      type: 'create_bill',
      payload: { title: 'Stuck', amount: 5 },
      status: 'syncing',
      attempts: 0,
      createdAt: '2026-12-20T09:00:00.000Z',
      updatedAt: 1,
    })
    await hydrateOfflineCachesForUser('user-a')
    expect((await readOutboxEntry('user-a', 'stuck-hyd')).status).toBe('pending')
    expect(getOutboxSnapshot().entries.map((e) => e.id)).toEqual(['stuck-hyd'])
  })

  it('classifies real supabase-js response shapes, busy/timeout/HTML 5xx codes, and 22003 overflow', () => {
    // Transient errors (including status passed from supabase-js response)
    expect(classifySyncError({ message: 'Service Unavailable' }, 503)).toMatchObject({ transient: true, code: 'transient' })
    expect(classifySyncError({ message: 'Too Many Requests' }, 429)).toMatchObject({ transient: true, code: 'transient' })
    expect(classifySyncError({ message: 'Request Timeout' }, 408)).toMatchObject({ transient: true, code: 'transient' })
    expect(classifySyncError({ message: 'JWT expired' }, 401)).toMatchObject({ transient: true, code: 'transient' })
    expect(classifySyncError({ message: '<html><body>502 Bad Gateway</body></html>' })).toMatchObject({ transient: true, code: 'transient' })
    expect(classifySyncError({ name: 'TimeoutError', message: 'The operation timed out.' })).toMatchObject({ transient: true, code: 'transient' })
    expect(classifySyncError(new TypeError('Failed to fetch'))).toMatchObject({ transient: true, code: 'transient' })
    for (const code of ['PGRST003', 'PGRST000', '57014', '40001', '40P01', '53300', '55P03']) {
      expect(classifySyncError({ code, message: 'busy' })).toMatchObject({ transient: true, code: 'transient' })
    }

    // Permanent errors
    expect(classifySyncError({ code: '23503', details: 'category_missing', message: 'x' })).toMatchObject({ transient: false, code: 'category_missing' })
    expect(classifySyncError({ message: 'Buyer not found' })).toMatchObject({ transient: false, code: 'member_missing' })
    expect(classifySyncError({ status: 403, message: 'x' })).toMatchObject({ transient: false, code: 'forbidden' })
    expect(classifySyncError({ status: 409, message: 'x' })).toMatchObject({ transient: false, code: 'conflict' })
    expect(classifySyncError({ code: '22023', message: 'bad' })).toMatchObject({ transient: false, code: 'validation' })
    expect(classifySyncError({ code: '23514', message: 'check' })).toMatchObject({ transient: false, code: 'validation' })
    expect(classifySyncError({ code: '22003', message: 'numeric field overflow' })).toMatchObject({
      transient: false,
      code: 'validation',
      message: expect.stringMatching(/too large/i),
    })
  })

  it('refuses syncing without a live non-fallback session matching userId, and sends concurrent runs once', async () => {
    await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'Locked' })

    const makeClient = (session) => ({
      auth: { getSession: vi.fn(async () => ({ data: { session }, error: null })) },
      rpc: vi.fn(async () => ({ data: { created: true }, error: null, status: 200 })),
    })

    for (const badSession of [
      null,
      { user: { id: 'user-b' }, access_token: 'tok' },
      { user: { id: 'user-a' }, isOfflineFallback: true },
      { user: { id: 'user-a' }, access_token: '' },
    ]) {
      const client = makeClient(badSession)
      await syncOutboxForUser('user-a', client)
      expect(client.rpc).not.toHaveBeenCalled()
      expect((await readOutboxEntries('user-a'))[0].status).toBe('pending')
    }

    const goodClient = makeClient({ user: { id: 'user-a' }, access_token: 'tok' })
    await Promise.all([syncOutboxForUser('user-a', goodClient), syncOutboxForUser('user-a', goodClient)])
    expect(goodClient.rpc).toHaveBeenCalledTimes(1)
  })

  it('handles response status on transient RPC failure, thrown fetch errors, non-blocking permanent failures, and idempotent { created: false }', async () => {
    const b1 = await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'First', createdAt: '2026-12-20T10:00:00Z' })
    const p1 = await enqueuePaymentDraft({ userId: 'user-a', groupId: 'g1', fromMember: 'm1', toMember: 'm2', amount: 4, createdAt: '2026-12-20T10:01:00Z' })
    const liveAuth = { getSession: vi.fn(async () => ({ data: { session: { user: { id: 'user-a' }, access_token: 'tok' } }, error: null })) }

    // Supabase puts HTTP 503 on response.status (not error.status) -> stays pending!
    const busyClient = {
      auth: liveAuth,
      rpc: vi.fn(async () => ({ data: null, error: { message: 'Service Unavailable' }, status: 503 })),
    }
    await syncOutboxForUser('user-a', busyClient, { nowMs: 10_000 })
    expect((await readOutboxEntry('user-a', b1.entry.id)).status).toBe('pending')

    // Thrown fetch error -> transient
    const throwClient = {
      auth: liveAuth,
      rpc: vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    }
    await syncOutboxForUser('user-a', throwClient, { nowMs: 10_000, force: true })
    expect((await readOutboxEntry('user-a', b1.entry.id)).status).toBe('pending')

    // Permanent failure on b1 does not block p1 behind it (with idempotent created:false)
    const mixedClient = {
      auth: liveAuth,
      rpc: vi.fn(async (name) =>
        name === 'create_bill_draft'
          ? { data: null, error: { code: '42501', message: 'not a member' }, status: 403 }
          : { data: { id: p1.entry.id, created: false }, error: null, status: 200 }
      ),
    }
    const res = await syncOutboxForUser('user-a', mixedClient, { nowMs: 20_000, force: true })
    expect(res).toMatchObject({ synced: 1, failed: 1, pending: 0 })
    expect((await readOutboxEntries('user-a')).map((e) => e.id)).toEqual([b1.entry.id])
  })

  it('blocks edit/retry/discard and protects syncing entries from hydrateOutboxForUser during an in-flight sync', async () => {
    const b1 = await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'InFlight', createdAt: '2026-12-20T10:00:00Z' })
    const b2 = await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'SecondBeforeEdit', createdAt: '2026-12-20T10:01:00Z' })

    let releaseFirst
    const firstEntered = new Promise((r) => {
      releaseFirst = r
    })
    let resolveFirstRpc
    const firstRpcPromise = new Promise((r) => {
      resolveFirstRpc = r
    })

    const sentTitles = []
    const client = {
      auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: 'user-a' }, access_token: 'tok' } }, error: null })) },
      rpc: vi.fn(async (_name, args) => {
        sentTitles.push(args.p_title)
        if (args.p_id === b1.entry.id) {
          releaseFirst()
          return firstRpcPromise
        }
        return { data: { id: args.p_id, created: true }, error: null, status: 200 }
      }),
    }

    const syncPromise = syncOutboxForUser('user-a', client)
    await firstEntered

    // While b1 is actively syncing:
    // 1. Editing, retrying, and discarding b1 are blocked
    expect((await updateOutboxDraft('user-a', b1.entry.id, { title: 'Mutated' })).ok).toBe(false)
    expect((await retryOutboxDraft('user-a', b1.entry.id)).ok).toBe(false)
    await discardOutboxDraft('user-a', b1.entry.id)
    expect((await readOutboxEntry('user-a', b1.entry.id)).status).toBe('syncing')

    // 2. hydrateOutboxForUser does NOT reset the live syncing entry back to pending
    await hydrateOutboxForUser('user-a')
    expect((await readOutboxEntry('user-a', b1.entry.id)).status).toBe('syncing')

    // 3. Editing b2 (still pending) BEFORE it is claimed sends the edited title, never the stale list snapshot
    expect((await updateOutboxDraft('user-a', b2.entry.id, { title: 'SecondAfterEdit' })).ok).toBe(true)

    // 4. Enqueueing b3 mid-run drains it in the same sync run
    await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'MidRunBill', createdAt: '2026-12-20T10:02:00Z' })

    resolveFirstRpc({ data: { id: b1.entry.id, created: true }, error: null, status: 200 })
    const res = await syncPromise
    expect(res.synced).toBe(3)
    expect(sentTitles).toEqual(['InFlight', 'SecondAfterEdit', 'MidRunBill'])
    expect(await readOutboxEntries('user-a')).toEqual([])
  })

  it('aborts an in-flight sync immediately when clearAllOfflineData runs (sign out and delete drafts)', async () => {
    const b1 = await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'Draft 1', createdAt: '2026-12-20T10:00:00Z' })
    await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'Draft 2', createdAt: '2026-12-20T10:01:00Z' })

    let onFirstCall
    const firstCalled = new Promise((r) => {
      onFirstCall = r
    })
    let resolveRpc
    const rpcPromise = new Promise((r) => {
      resolveRpc = r
    })

    const client = {
      auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: 'user-a' }, access_token: 'tok' } }, error: null })) },
      rpc: vi.fn(async () => {
        onFirstCall()
        return rpcPromise
      }),
    }

    const syncPromise = syncOutboxForUser('user-a', client)
    await firstCalled

    // User clicks "Sign out and delete drafts" while Draft 1's RPC is in flight
    await clearAllOfflineData()
    resolveRpc({ data: null, error: { message: 'Failed to fetch' }, status: 0 })

    await syncPromise
    // Must not resurrect Draft 1 and must not send Draft 2
    expect(client.rpc).toHaveBeenCalledTimes(1)
    expect(await readOutboxEntries('user-a')).toEqual([])
    expect(await readOutboxEntry('user-a', b1.entry.id)).toBeNull()
  })

  it('surfaces a conflict instead of silently dropping edits when edited after a transient send attempt and server returns { created: false }', async () => {
    const b1 = await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'Original' })
    const liveAuth = { getSession: vi.fn(async () => ({ data: { session: { user: { id: 'user-a' }, access_token: 'tok' } }, error: null })) }

    // First attempt hits lost-response transient error -> attempts = 1, pending
    await syncOutboxForUser(
      'user-a',
      { auth: liveAuth, rpc: vi.fn(async () => ({ data: null, error: { message: 'Failed to fetch' }, status: 0 })) },
      { nowMs: 1000 }
    )
    expect((await readOutboxEntry('user-a', b1.entry.id)).attempts).toBe(1)

    // Programmatic edit flags editedAfterAttempt
    await updateOutboxDraft('user-a', b1.entry.id, { title: 'Edited after lost response' })

    // Next sync receives { created: false } -> server already committed original!
    const res = await syncOutboxForUser(
      'user-a',
      { auth: liveAuth, rpc: vi.fn(async () => ({ data: { id: b1.entry.id, created: false }, error: null, status: 200 })) },
      { nowMs: 2000, force: true }
    )
    expect(res.synced).toBe(0)
    expect(res.failed).toBe(1)
    const stored = await readOutboxEntry('user-a', b1.entry.id)
    expect(stored.status).toBe('failed')
    expect(stored.lastError).toMatch(/already saved on the server/i)
  })
})
