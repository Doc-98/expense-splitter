import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import {
  OFFLINE_DB_NAME,
  OFFLINE_STORE_NAME,
  clearAllOfflineData,
  clearOfflineSession,
  deleteOfflineDataForUser,
  getActiveOfflineUser,
  getCachedOfflineLastUpdated,
  getOfflineLastUpdated,
  readAllOfflineSnapshots,
  readOfflineSession,
  readOfflineSnapshot,
  saveOfflineSession,
  setActiveOfflineUser,
  subscribeOfflineLastUpdated,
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

  it('saves, reads, and clears offline session identity', async () => {
    await saveOfflineSession({ id: 'u-1', email: 'test@example.com' })
    expect(await readOfflineSession()).toEqual({ id: 'u-1', email: 'test@example.com' })

    await clearOfflineSession()
    expect(await readOfflineSession()).toBeNull()
  })

  it('degrades cleanly without throwing when indexedDB is unavailable or fails', async () => {
    globalThis.indexedDB = undefined
    await expect(writeOfflineSnapshot('u1', 'ns', 'k', { x: 1 })).resolves.toBeUndefined()
    await expect(readOfflineSnapshot('u1', 'ns', 'k')).resolves.toBeNull()
    await expect(readAllOfflineSnapshots('u1')).resolves.toEqual([])
    await expect(getOfflineLastUpdated('u1')).resolves.toBeNull()
    await expect(deleteOfflineDataForUser('u1')).resolves.toBeUndefined()
    await expect(clearAllOfflineData()).resolves.toBeUndefined()
    await expect(readOfflineSession()).resolves.toBeNull()
  })
})
