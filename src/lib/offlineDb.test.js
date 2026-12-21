import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import {
  OFFLINE_DB_NAME,
  OFFLINE_DB_VERSION,
  OFFLINE_OUTBOX_STORE_NAME,
  OFFLINE_STORE_NAME,
  clearAllOfflineData,
  clearOfflineSession,
  countOutboxEntries,
  deleteOfflineDataForUser,
  deleteOutboxEntry,
  getActiveOfflineUser,
  getCachedOfflineLastUpdated,
  getOfflineLastUpdated,
  putOutboxEntry,
  readAllOfflineSnapshots,
  readOfflineSession,
  readOfflineSnapshot,
  readOutboxEntries,
  readOutboxEntry,
  saveOfflineSession,
  setActiveOfflineUser,
  subscribeOfflineLastUpdated,
  updateOutboxEntry,
  writeOfflineSnapshot,
} from './offlineDb'

const originalIndexedDb = globalThis.indexedDB

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser(null)
})

afterEach(() => {
  globalThis.indexedDB = originalIndexedDb
  setActiveOfflineUser(null)
})

describe('offlineDb', () => {
  it('exports the documented DB and store names', () => {
    expect(OFFLINE_DB_NAME).toBe('spesa-offline')
    expect(OFFLINE_STORE_NAME).toBe('snapshots')
    expect(OFFLINE_OUTBOX_STORE_NAME).toBe('outbox')
    expect(OFFLINE_DB_VERSION).toBe(2)
  })

  it('writes and reads snapshots strictly isolated by userId', async () => {
    setActiveOfflineUser('user-a')
    expect(getActiveOfflineUser()).toBe('user-a')

    await writeOfflineSnapshot('user-a', 'spesa-cache-groups-list', 'all', [{ id: 'g1', name: 'Rome' }], 1000)
    await writeOfflineSnapshot('user-b', 'spesa-cache-groups-list', 'all', [{ id: 'g2', name: 'Paris' }], 2000)

    const snapA = await readOfflineSnapshot('user-a', 'spesa-cache-groups-list', 'all')
    const snapB = await readOfflineSnapshot('user-b', 'spesa-cache-groups-list', 'all')
    expect(snapA).toEqual({ value: [{ id: 'g1', name: 'Rome' }], updatedAt: 1000 })
    expect(snapB).toEqual({ value: [{ id: 'g2', name: 'Paris' }], updatedAt: 2000 })

    const allA = await readAllOfflineSnapshots('user-a')
    expect(allA).toHaveLength(1)
    expect(allA[0].value[0].name).toBe('Rome')

    expect(await getOfflineLastUpdated('user-a')).toBe(1000)
    expect(await getOfflineLastUpdated('user-b')).toBe(2000)
  })

  it('notifies subscribers when active user lastUpdated changes and resets on user switch', async () => {
    const listener = vi.fn()
    const unsub = subscribeOfflineLastUpdated(listener)

    setActiveOfflineUser('user-a')
    await writeOfflineSnapshot('user-a', 'ns', 'k1', { a: 1 }, 5000)
    expect(getCachedOfflineLastUpdated()).toBe(5000)
    expect(listener).toHaveBeenCalledWith(5000)

    // Older write does not move cachedLastUpdated backwards
    await writeOfflineSnapshot('user-a', 'ns', 'k2', { a: 2 }, 3000)
    expect(getCachedOfflineLastUpdated()).toBe(5000)

    // Switching user resets cachedLastUpdated
    setActiveOfflineUser('user-b')
    expect(getCachedOfflineLastUpdated()).toBeNull()
    expect(listener).toHaveBeenLastCalledWith(null)

    unsub()
  })

  it('deleteOfflineDataForUser removes only that user and clearAllOfflineData wipes everything', async () => {
    await writeOfflineSnapshot('user-a', 'ns', 'k1', 'secret-a', 1000)
    await writeOfflineSnapshot('user-b', 'ns', 'k1', 'secret-b', 2000)
    await saveOfflineSession({ id: 'user-a', email: 'a@example.com' })

    await deleteOfflineDataForUser('user-a')
    expect(await readAllOfflineSnapshots('user-a')).toEqual([])
    expect(await readAllOfflineSnapshots('user-b')).toHaveLength(1)

    await clearAllOfflineData()
    expect(await readAllOfflineSnapshots('user-b')).toEqual([])
    expect(await readOfflineSession()).toBeNull()
  })

  it('saves, reads, and clears offline session identity — storing only { id, email } and never tokens', async () => {
    await saveOfflineSession({
      id: 'u-1',
      email: 'test@example.com',
      phone: '+15550100',
      app_metadata: { provider: 'email' },
      user_metadata: { full_name: 'Alice Invented' },
      access_token: 'ACCESS-TOKEN-SENTINEL',
      refresh_token: 'REFRESH-TOKEN-SENTINEL',
    })
    expect(await readOfflineSession()).toEqual({ id: 'u-1', email: 'test@example.com' })
    const dump = JSON.stringify(globalThis.indexedDB._rawRecords())
    expect(dump).not.toContain('ACCESS-TOKEN-SENTINEL')
    expect(dump).not.toContain('REFRESH-TOKEN-SENTINEL')
    expect(dump).not.toContain('+15550100')
    expect(dump).not.toContain('Alice Invented')

    await clearOfflineSession()
    expect(await readOfflineSession()).toBeNull()
  })

  it('overwrites existing snapshots in place, defaults updatedAt, round-trips Map/Set, and uses userId:namespace:key', async () => {
    const before = Date.now()
    await writeOfflineSnapshot('user-a', 'spesa-cache-stats-account', 'k1', {
      byGroup: new Map([
        ['g1', { n: 1 }],
        ['g2', { n: 2 }],
      ]),
      ids: new Set(['a', 'b']),
    })
    const after = Date.now()

    const got = await readOfflineSnapshot('user-a', 'spesa-cache-stats-account', 'k1')
    expect(got.updatedAt).toBeGreaterThanOrEqual(before)
    expect(got.updatedAt).toBeLessThanOrEqual(after + 50)
    expect(Object.prototype.toString.call(got.value.byGroup)).toBe('[object Map]')
    expect(got.value.byGroup.get('g2')).toEqual({ n: 2 })
    expect(Object.prototype.toString.call(got.value.ids)).toBe('[object Set]')
    expect([...got.value.ids].sort()).toEqual(['a', 'b'])

    const raw = globalThis.indexedDB._rawRecords()
    expect(raw.some((r) => r.key === 'user-a:spesa-cache-stats-account:k1')).toBe(true)
    expect(raw.some((r) => r.value?.userId === 'user-a')).toBe(true)

    await writeOfflineSnapshot('user-a', 'spesa-cache-stats-account', 'k1', { replaced: true }, 999)
    expect(await readOfflineSnapshot('user-a', 'spesa-cache-stats-account', 'k1')).toEqual({
      value: { replaced: true },
      updatedAt: 999,
    })
    expect(await readAllOfflineSnapshots('user-a')).toHaveLength(1)
  })

  it('ignores corrupt/junk records in the store without crashing', async () => {
    await writeOfflineSnapshot('user-a', 'ns', 'k', 'good', 1)
    globalThis.indexedDB._databases
      .get('spesa-offline')
      .get('snapshots')
      .storeMap.set('junk', { id: 'junk', weird: true })

    await expect(readAllOfflineSnapshots('user-a')).resolves.toEqual([
      { namespace: 'ns', key: 'k', value: 'good', updatedAt: 1 },
    ])
    await expect(readOfflineSnapshot('user-a', 'ns', 'nope')).resolves.toBeNull()
  })

  it('stops notifying a listener after unsubscribe', async () => {
    const listener = vi.fn()
    const unsub = subscribeOfflineLastUpdated(listener)
    setActiveOfflineUser('user-a')
    listener.mockClear()
    unsub()
    await writeOfflineSnapshot('user-a', 'ns', 'k1', 1, 99)
    expect(listener).not.toHaveBeenCalled()
  })

  it('degrades cleanly without throwing when indexedDB is unavailable or open throws/errors/blocks', async () => {
    for (const factory of [
      () => undefined,
      () => createFakeIndexedDb({ openMode: 'throw' }),
      () => createFakeIndexedDb({ openMode: 'error' }),
      () => createFakeIndexedDb({ openMode: 'blocked' }),
    ]) {
      globalThis.indexedDB = factory()
      await expect(writeOfflineSnapshot('u1', 'ns', 'k', { x: 1 })).resolves.toBeUndefined()
      await expect(readOfflineSnapshot('u1', 'ns', 'k')).resolves.toBeNull()
      await expect(readAllOfflineSnapshots('u1')).resolves.toEqual([])
      await expect(getOfflineLastUpdated('u1')).resolves.toBeNull()
      await expect(saveOfflineSession({ id: 'u1', email: 'u1@example.com' })).resolves.toBeUndefined()
      await expect(readOfflineSession()).resolves.toBeNull()
      await expect(clearOfflineSession()).resolves.toBeUndefined()
      await expect(deleteOfflineDataForUser('u1')).resolves.toBeUndefined()
      await expect(clearAllOfflineData()).resolves.toBeUndefined()
      await expect(
        putOutboxEntry({ id: 'd1', userId: 'u1', groupId: 'g1', type: 'create_bill', status: 'pending', createdAt: '2026-12-20T10:00:00Z' })
      ).resolves.toBe(false)
      await expect(readOutboxEntries('u1')).resolves.toEqual([])
      await expect(countOutboxEntries('u1')).resolves.toEqual({ total: 0, pending: 0, syncing: 0, failed: 0 })
    }
  })

  it('stores, isolates, sorts FIFO, updates, counts, and wipes outbox entries per user', async () => {
    const ok1 = await putOutboxEntry({
      id: 'b-2',
      userId: 'user-a',
      groupId: 'g1',
      type: 'create_bill',
      payload: { title: 'Second' },
      status: 'pending',
      createdAt: '2026-12-20T12:00:00.000Z',
      updatedAt: 2,
    })
    const ok2 = await putOutboxEntry({
      id: 'b-1',
      userId: 'user-a',
      groupId: 'g1',
      type: 'create_bill',
      payload: { title: 'First' },
      status: 'failed',
      createdAt: '2026-12-20T11:00:00.000Z',
      updatedAt: 1,
    })
    const ok3 = await putOutboxEntry({
      id: 'p-1',
      userId: 'user-b',
      groupId: 'g2',
      type: 'create_payment',
      payload: { amount: 15 },
      status: 'syncing',
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: 3,
    })
    expect([ok1, ok2, ok3]).toEqual([true, true, true])

    const aEntries = await readOutboxEntries('user-a')
    expect(aEntries.map((e) => e.id)).toEqual(['b-1', 'b-2'])
    expect(await readOutboxEntry('user-b', 'b-1')).toBeNull()
    expect(await countOutboxEntries('user-a')).toEqual({ total: 2, pending: 1, syncing: 0, failed: 1 })
    expect(await countOutboxEntries('user-b')).toEqual({ total: 1, pending: 0, syncing: 1, failed: 0 })

    // Cross-user update/delete must be ignored
    expect(await updateOutboxEntry('user-b', 'b-1', { status: 'pending' })).toBeNull()
    await deleteOutboxEntry('user-b', 'b-1')
    expect(await readOutboxEntry('user-a', 'b-1')).not.toBeNull()

    // Same-user update works
    const updated = await updateOutboxEntry('user-a', 'b-1', { status: 'pending', lastError: null })
    expect(updated?.status).toBe('pending')

    // deleteOfflineDataForUser clears both snapshots and outbox for user-a only
    await writeOfflineSnapshot('user-a', 'ns', 'k1', { a: 1 }, 100)
    await deleteOfflineDataForUser('user-a')
    expect(await readAllOfflineSnapshots('user-a')).toEqual([])
    expect(await readOutboxEntries('user-a')).toEqual([])
    expect(await readOutboxEntries('user-b')).toHaveLength(1)

    // clearAllOfflineData clears outbox for all users
    await clearAllOfflineData()
    expect(await readOutboxEntries('user-b')).toEqual([])
  })
})
