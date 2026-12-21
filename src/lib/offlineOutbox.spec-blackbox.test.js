// Black-box tests for docs/brief/offline-drafts-sync.md, B1.5, B2 and B4.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { putOutboxEntry, readOutboxEntries, readOutboxEntry, setActiveOfflineUser, updateOutboxEntry } from './offlineDb'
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
  retryOutboxDraft,
  subscribeOutbox,
  subscribeOutboxSynced,
  syncOutboxForUser,
  updateOutboxDraft,
} from './offlineOutbox'

const { client } = vi.hoisted(() => ({
  client: { rpc: vi.fn(), from: vi.fn(), auth: { getSession: vi.fn() } },
}))
vi.mock('../supabaseClient', () => ({ supabase: client }))

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
const setOnline = (value) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })

const NOW = Date.parse('2026-12-21T12:00:00Z')
const T1 = '2026-12-01T10:00:00.000Z'
const T2 = '2026-12-02T10:00:00.000Z'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ok = (data = { created: true }) => Promise.resolve({ data, error: null, status: 200 })
const fail = (error, status) => Promise.resolve({ data: null, error, status })
// The entry shape is not specified by the brief: fields may sit on the entry or in entry.payload.
const field = (e, key) => e?.payload?.[key] ?? e?.[key]

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser('u1')
  clearOutboxMemoryState()
  // Offline while drafting, so nothing syncs behind the test's back.
  setOnline(false)
  client.rpc.mockReset().mockImplementation(() => ok())
  client.auth.getSession
    .mockReset()
    .mockResolvedValue({ data: { session: { user: { id: 'u1' }, access_token: 't' } }, error: null })
})
afterEach(() => {
  clearOutboxMemoryState()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
})

async function bill(extra = {}) {
  const result = await enqueueBillDraft({
    userId: 'u1',
    groupId: 'g1',
    title: 'Dinner',
    amount: 12.35,
    paidBy: 'm1',
    buyerIds: ['m1', 'm2'],
    createdAt: T1,
    ...extra,
  })
  expect(result.ok).toBe(true)
  return result.entry
}
async function payment(extra = {}) {
  const result = await enqueuePaymentDraft({
    userId: 'u1',
    groupId: 'g1',
    fromMember: 'm1',
    toMember: 'm2',
    amount: 7.05,
    createdAt: T2,
    ...extra,
  })
  expect(result.ok).toBe(true)
  return result.entry
}
const sync = (opts = {}) => {
  setOnline(true)
  return syncOutboxForUser('u1', client, { nowMs: NOW, ...opts })
}

describe('constants', () => {
  it('matches the documented notice key and message', () => {
    expect(OFFLINE_WIPED_NOTICE_KEY).toBe('spesa-offline-wiped-notice')
    expect(OFFLINE_WIPED_NOTICE_MESSAGE).toBe(
      'You were signed out. Any unsynced offline drafts were cleared from this device.'
    )
  })
})

describe('B2 enqueue / edit / discard', () => {
  it('persists a pending bill draft with a UUID id and the given createdAt', async () => {
    const e = await bill()
    expect(e.id).toMatch(UUID)
    const stored = await readOutboxEntry('u1', e.id)
    expect(stored).toMatchObject({ id: e.id, userId: 'u1', status: 'pending', createdAt: T1 })
    expect(field(stored, 'title')).toBe('Dinner')
  })

  it('persists a payment draft; two drafts get different ids', async () => {
    const a = await payment()
    const b = await payment()
    expect(a.id).not.toBe(b.id)
    expect(await readOutboxEntries('u1')).toHaveLength(2)
  })

  it('returns ok:false when persistence fails (never pretends to succeed)', async () => {
    globalThis.indexedDB = undefined
    const b = await enqueueBillDraft({ userId: 'u1', groupId: 'g1', title: 'X' })
    const p = await enqueuePaymentDraft({ userId: 'u1', groupId: 'g1', fromMember: 'm1', toMember: 'm2', amount: 1 })
    expect(b.ok).toBe(false)
    expect(b.error).toBeTruthy()
    expect(p.ok).toBe(false)
    expect(p.error).toBeTruthy()
  })

  it('notifies subscribers and exposes the draft in the snapshot', async () => {
    await hydrateOutboxForUser('u1')
    const listener = vi.fn()
    const unsubscribe = subscribeOutbox(listener)
    const e = await bill()
    expect(listener).toHaveBeenCalled()
    expect(getOutboxSnapshot().userId).toBe('u1')
    expect(getOutboxSnapshot().entries.map((x) => x.id)).toEqual([e.id])
    unsubscribe()
  })

  it('editing a failed draft resets it to pending and clears the error fields', async () => {
    const e = await bill()
    await updateOutboxEntry('u1', e.id, {
      status: 'failed',
      lastError: 'nope',
      lastErrorCode: 'validation',
      nextRetryAt: NOW + 1000,
      attempts: 3,
    })
    const result = await updateOutboxDraft('u1', e.id, { title: 'Lunch' })
    expect(result.ok).toBe(true)
    const stored = await readOutboxEntry('u1', e.id)
    expect(stored.status).toBe('pending')
    expect(stored.lastError ?? null).toBeNull()
    expect(stored.lastErrorCode ?? null).toBeNull()
    expect(stored.nextRetryAt ?? null).toBeNull()
    expect(stored.attempts ?? 0).toBe(0)
    expect(field(stored, 'title')).toBe('Lunch')
  })

  it('cannot edit or discard another user\'s draft', async () => {
    const e = await bill()
    const result = await updateOutboxDraft('u2', e.id, { title: 'Hijack' })
    expect(result.ok).toBe(false)
    await discardOutboxDraft('u2', e.id)
    expect(field(await readOutboxEntry('u1', e.id), 'title')).toBe('Dinner')
  })

  it('discard removes the draft', async () => {
    const e = await bill()
    await discardOutboxDraft('u1', e.id)
    expect(await readOutboxEntries('u1')).toEqual([])
  })

  it('B4.5 retry resets a failed draft, keeping the category unless clearCategory', async () => {
    const e = await bill({ categoryId: 'cat-1' })
    const markFailed = () =>
      updateOutboxEntry('u1', e.id, { status: 'failed', attempts: 4, nextRetryAt: NOW + 5000, lastError: 'x' })

    await markFailed()
    await retryOutboxDraft('u1', e.id)
    let stored = await readOutboxEntry('u1', e.id)
    expect(stored).toMatchObject({ status: 'pending', attempts: 0 })
    expect(stored.nextRetryAt ?? null).toBeNull()
    expect(field(stored, 'categoryId')).toBe('cat-1')

    await markFailed()
    await retryOutboxDraft('u1', e.id, { clearCategory: true })
    stored = await readOutboxEntry('u1', e.id)
    expect(stored.status).toBe('pending')
    expect(field(stored, 'categoryId') ?? null).toBeNull()
  })
})

describe('B1.5 hydration and user switching', () => {
  const raw = (id, userId, status) => ({
    id,
    userId,
    groupId: 'g1',
    type: 'create_bill',
    status,
    createdAt: T1,
    attempts: 0,
    payload: { title: id },
  })

  it('resets entries left syncing to pending', async () => {
    await putOutboxEntry(raw('a', 'u1', 'syncing'))
    await putOutboxEntry(raw('b', 'u1', 'failed'))
    const entries = await hydrateOutboxForUser('u1')
    expect(entries.map((e) => [e.id, e.status])).toEqual([
      ['a', 'pending'],
      ['b', 'failed'],
    ])
    expect((await readOutboxEntry('u1', 'a')).status).toBe('pending')
  })

  it('hydrateOfflineCachesForUser also hydrates the outbox', async () => {
    await putOutboxEntry(raw('a', 'u1', 'syncing'))
    await hydrateOfflineCachesForUser('u1')
    expect((await readOutboxEntry('u1', 'a')).status).toBe('pending')
    expect(getOutboxSnapshot().entries.map((e) => e.id)).toEqual(['a'])
  })

  it('never shows user A drafts after switching to user B', async () => {
    await putOutboxEntry(raw('a', 'u1', 'pending'))
    await putOutboxEntry(raw('z', 'u2', 'pending'))
    await hydrateOutboxForUser('u1')
    setActiveOfflineUser('u2')
    await hydrateOutboxForUser('u2')
    expect(getOutboxSnapshot().userId).toBe('u2')
    expect(getOutboxSnapshot().entries.map((e) => e.id)).toEqual(['z'])
    clearOutboxMemoryState()
    expect(getOutboxSnapshot()).toMatchObject({ userId: null, entries: [] })
  })
})

describe('B4.4 classifySyncError', () => {
  it.each([
    ['fetch failure', new TypeError('Failed to fetch')],
    ['network', { message: 'NetworkError when attempting to fetch resource.' }],
    ['status 0', { status: 0, message: '' }],
    ['408', { status: 408, message: 'x' }],
    ['429', { status: 429, message: 'x' }],
    ['500', { status: 500, message: 'x' }],
    ['503', { status: 503, message: 'x' }],
    ['timeout', { name: 'TimeoutError', message: 'The operation timed out.' }],
  ])('transient: %s', (_name, error) => {
    expect(classifySyncError(error)).toMatchObject({ transient: true, code: 'transient' })
  })

  it.each([
    ['category_missing', { code: '23503', details: 'category_missing', message: 'x' }],
    ['category_missing', { message: 'Category not found' }],
    ['member_missing', { code: '23503', details: 'member_missing', message: 'x' }],
    ['member_missing', { message: 'Payer not found' }],
    ['member_missing', { message: 'Buyer not found' }],
    ['member_missing', { message: 'Member not found' }],
    ['forbidden', { code: '42501', message: 'x' }],
    ['forbidden', { status: 403, message: 'x' }],
    ['forbidden', { message: 'You are not a member of this group' }],
    ['conflict', { code: '23505', message: 'Bill id conflict' }],
    ['conflict', { status: 409, message: 'x' }],
    ['validation', { code: '22023', message: 'x' }],
    ['validation', { code: '23514', message: 'x' }],
    ['validation', { status: 400, message: 'x' }],
    ['validation', { status: 422, message: 'x' }],
  ])('permanent: %s from %o', (code, error) => {
    const result = classifySyncError(error)
    expect(result).toMatchObject({ transient: false, code })
    expect(typeof result.message).toBe('string')
    expect(result.message.length).toBeGreaterThan(0)
  })
})

describe('B4.4 computeBackoffMs', () => {
  it('follows the documented schedule by attempt number and caps at 5 minutes', () => {
    expect([1, 2, 3, 4, 5].map((n) => computeBackoffMs(n))).toEqual([2000, 5000, 15000, 60000, 300000])
    expect(computeBackoffMs(50)).toBe(300000)
  })
})

describe('B4 syncOutboxForUser', () => {
  it('calls create_bill_draft with the documented params', async () => {
    const e = await bill({ note: 'window table', categoryId: 'cat-1' })
    await sync()
    expect(client.rpc).toHaveBeenCalledTimes(1)
    const [name, params] = client.rpc.mock.calls[0]
    expect(name).toBe('create_bill_draft')
    expect(params).toMatchObject({
      p_id: e.id,
      p_group_id: 'g1',
      p_title: 'Dinner',
      p_note: 'window table',
      p_paid_by: 'm1',
      p_category_id: 'cat-1',
      p_created_at: T1,
      p_amount: 12.35,
      p_buyer_ids: ['m1', 'm2'],
    })
    expect(params.p_item_id).toMatch(UUID)
  })

  it('sends a blank amount as null', async () => {
    await bill({ amount: null })
    await sync()
    const params = client.rpc.mock.calls[0][1]
    expect(params.p_amount).toBeNull()
  })

  it('keeps a negative amount', async () => {
    await bill({ amount: -3.5 })
    await sync()
    expect(client.rpc.mock.calls[0][1].p_amount).toBe(-3.5)
  })

  it('calls create_payment_draft with the documented params', async () => {
    const e = await payment()
    await sync()
    expect(client.rpc.mock.calls[0]).toEqual([
      'create_payment_draft',
      { p_id: e.id, p_group_id: 'g1', p_from_member: 'm1', p_to_member: 'm2', p_amount: 7.05, p_created_at: T2 },
    ])
  })

  it('replays FIFO by createdAt, deletes on success, emits group ids', async () => {
    const later = await payment({ groupId: 'g2' })
    const earlier = await bill()
    const synced = vi.fn()
    const unsubscribe = subscribeOutboxSynced(synced)
    const result = await sync()
    unsubscribe()
    expect(client.rpc.mock.calls.map((c) => c[1].p_id)).toEqual([earlier.id, later.id])
    expect(result).toMatchObject({ synced: 2, failed: 0, pending: 0 })
    expect([...result.syncedGroupIds].sort()).toEqual(['g1', 'g2'])
    // The brief does not say whether listeners get one id per call or a list.
    expect(synced.mock.calls.map((c) => c[0]).flat().sort()).toEqual(['g1', 'g2'])
    expect(await readOutboxEntries('u1')).toEqual([])
    expect(getOutboxSnapshot().entries).toEqual([])
  })

  it('treats { created: false } (lost response) as success', async () => {
    await bill()
    client.rpc.mockImplementation(() => ok({ created: false }))
    const result = await sync()
    expect(result.synced).toBe(1)
    expect(await readOutboxEntries('u1')).toEqual([])
  })

  it('transient failure keeps pending with attempts+1 and backoff; skipped until due unless forced', async () => {
    const e = await bill()
    client.rpc.mockImplementation(() => fail({ message: 'TypeError: Failed to fetch' }, 0))
    await sync()
    let stored = await readOutboxEntry('u1', e.id)
    expect(stored).toMatchObject({ status: 'pending', attempts: 1, nextRetryAt: NOW + computeBackoffMs(1) })

    client.rpc.mockClear()
    await sync({ nowMs: NOW + 1 })
    expect(client.rpc).not.toHaveBeenCalled()

    await sync({ nowMs: stored.nextRetryAt + 1 })
    expect(client.rpc).toHaveBeenCalledTimes(1)
    stored = await readOutboxEntry('u1', e.id)
    expect(stored.attempts).toBe(2)
    expect(stored.nextRetryAt).toBeGreaterThan(NOW)

    client.rpc.mockClear().mockImplementation(() => ok())
    await sync({ nowMs: NOW + 1, force: true })
    expect(client.rpc).toHaveBeenCalledTimes(1)
    expect(await readOutboxEntries('u1')).toEqual([])
  })

  it('a thrown fetch error is transient too', async () => {
    const e = await bill()
    client.rpc.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')))
    await sync()
    expect(await readOutboxEntry('u1', e.id)).toMatchObject({ status: 'pending', attempts: 1 })
  })

  it('permanent failure marks failed, stores the reason and stops auto-retrying', async () => {
    const e = await bill()
    client.rpc.mockImplementation(() =>
      fail({ code: '23503', details: 'category_missing', message: 'Category not found' }, 409)
    )
    const result = await sync()
    expect(result).toMatchObject({ synced: 0, failed: 1 })
    const stored = await readOutboxEntry('u1', e.id)
    expect(stored).toMatchObject({ status: 'failed', lastErrorCode: 'category_missing' })
    expect(stored.lastError).toBeTruthy()

    client.rpc.mockClear()
    await sync({ nowMs: NOW + 10_000_000, force: true })
    expect(client.rpc).not.toHaveBeenCalled()
  })

  it('one permanent failure does not block the entries behind it', async () => {
    const bad = await bill()
    await payment()
    client.rpc.mockImplementation((name) =>
      name === 'create_bill_draft' ? fail({ code: '42501', message: 'not a member' }, 403) : ok()
    )
    const result = await sync()
    expect(result).toMatchObject({ synced: 1, failed: 1 })
    expect((await readOutboxEntries('u1')).map((x) => x.id)).toEqual([bad.id])
  })

  it('does not sync under a session belonging to another user', async () => {
    await bill()
    client.auth.getSession.mockResolvedValue({ data: { session: { user: { id: 'u2' } } }, error: null })
    await sync()
    expect(client.rpc).not.toHaveBeenCalled()
    expect(await readOutboxEntries('u1')).toHaveLength(1)
  })

  it('does not sync without a live session', async () => {
    await bill()
    client.auth.getSession.mockResolvedValue({ data: { session: null }, error: null })
    await sync()
    expect(client.rpc).not.toHaveBeenCalled()
    expect(await readOutboxEntries('u1')).toHaveLength(1)
  })

  it('concurrent runs send each draft once', async () => {
    await bill()
    await Promise.all([sync(), sync()])
    expect(client.rpc).toHaveBeenCalledTimes(1)
  })
})
