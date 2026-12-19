import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import {
  clearAllOfflineData,
  getCachedOfflineLastUpdated,
  setActiveOfflineUser,
  writeOfflineSnapshot,
} from './offlineDb'
import {
  OFFLINE_PERSONAL_GROUP_NS,
  OFFLINE_PROFILE_NS,
  formatLastUpdated,
  hydrateOfflineCachesForUser,
} from './offlineHydration'
import { clearAllLruCaches, createLruCache } from './lruCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from './groupsListCache'
import { billViewCache } from './billViewCache'
import { clearCachedPersonalGroupId, getCachedPersonalGroupId } from './personalGroupCache'

const originalIndexedDb = globalThis.indexedDB

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  clearAllLruCaches()
  clearCachedPersonalGroupId()
  setActiveOfflineUser(null)
  sessionStorage.clear()
})

afterEach(async () => {
  await clearAllOfflineData()
  clearAllLruCaches()
  clearCachedPersonalGroupId()
  globalThis.indexedDB = originalIndexedDb
  vi.useRealTimers()
})

describe('hydrateOfflineCachesForUser', () => {
  it('hydrates eager caches, lazy-loaded caches created later, personal group id, and displayName strictly for userId', async () => {
    await writeOfflineSnapshot('user-1', 'spesa-cache-groups-list', GROUPS_LIST_CACHE_KEY, [{ id: 'g1', name: 'Trip' }], 10_000)
    await writeOfflineSnapshot('user-1', 'spesa-cache-bill-view', 'g1:b1', { bill: { id: 'b1', title: 'Dinner' } }, 20_000)
    await writeOfflineSnapshot('user-1', 'spesa-cache-lazy-tab', 'g1', [{ id: 'cat-1' }], 15_000)
    await writeOfflineSnapshot('user-1', OFFLINE_PERSONAL_GROUP_NS, 'id', 'personal-1', 12_000)
    await writeOfflineSnapshot('user-1', OFFLINE_PROFILE_NS, 'displayName', 'Alice', 13_000)
    // User 2's data must NEVER leak into user 1's hydration
    await writeOfflineSnapshot('user-2', 'spesa-cache-groups-list', GROUPS_LIST_CACHE_KEY, [{ id: 'g9', name: 'Secret' }], 99_000)

    const result = await hydrateOfflineCachesForUser('user-1')

    expect(result).toEqual({ count: 5, lastUpdated: 20_000, displayName: 'Alice' })
    expect(getCachedOfflineLastUpdated()).toBe(20_000)
    expect(groupsListCache.get(GROUPS_LIST_CACHE_KEY)).toEqual([{ id: 'g1', name: 'Trip' }])
    expect(billViewCache.get('g1:b1')).toEqual({ bill: { id: 'b1', title: 'Dinner' } })
    expect(getCachedPersonalGroupId()).toBe('personal-1')

    // Lazy cache created AFTER hydration picks up its queued IndexedDB snapshot immediately
    const lazyCache = createLruCache(5, 'spesa-cache-lazy-tab')
    expect(lazyCache.get('g1')).toEqual([{ id: 'cat-1' }])
  })

  it('mirrors persisted LRU cache writes to IndexedDB under active user and cancels on clear()', async () => {
    vi.useFakeTimers()
    setActiveOfflineUser('user-1')
    const cache = createLruCache(3, 'spesa-cache-mirror-test')
    cache.set('k1', { total: 42 })
    vi.advanceTimersByTime(400)
    await Promise.resolve()
    await Promise.resolve()

    // Clear memory + sessionStorage and re-hydrate to verify IndexedDB round-trip
    clearAllLruCaches()
    expect(cache.get('k1')).toBeUndefined()

    const hydrated = await hydrateOfflineCachesForUser('user-1')
    expect(hydrated.count).toBeGreaterThanOrEqual(1)
    expect(cache.get('k1')).toEqual({ total: 42 })
  })
})

describe('formatLastUpdated', () => {
  it('formats recent, same-day, yesterday, and older timestamps clearly', () => {
    const now = new Date(2026, 11, 19, 14, 30, 0).getTime()
    expect(formatLastUpdated(null, now)).toBe('')
    expect(formatLastUpdated(now - 20_000, now)).toBe('just now')
    expect(formatLastUpdated(now - 5 * 60_000, now)).toBe('5 min ago')
    expect(formatLastUpdated(new Date(2026, 11, 19, 9, 15, 0).getTime(), now)).toMatch(/^today at /)
    expect(formatLastUpdated(new Date(2026, 11, 18, 18, 45, 0).getTime(), now)).toMatch(/^yesterday at /)
    expect(formatLastUpdated(new Date(2026, 10, 5, 10, 0, 0).getTime(), now)).toMatch(/at /)
    expect(formatLastUpdated(new Date(2025, 4, 1, 10, 0, 0).getTime(), now)).toContain('2025')
  })
})
