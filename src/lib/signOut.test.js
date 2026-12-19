import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createLruCache, clearAllLruCaches } from './lruCache'
import { signOutAndClearCaches } from './signOut'
import { groupViewCache } from './groupViewCache'
import { accountStatsPayloadCache, groupStatsPayloadCache } from './statsPayloadCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from './groupsListCache'
import { avatarIconCache, ACCOUNT_AVATAR_ICON_CACHE_KEY } from './avatarIconCache'
import { budgetsCache, BUDGETS_CACHE_KEY } from './budgetsCache'
import { settingsGroupsCache, SETTINGS_GROUPS_CACHE_KEY } from './settingsGroupsCache'
import { groupCategoriesCache } from './groupCategoriesCache'
import { groupRosterCache } from './groupRosterCache'
import { groupSubscriptionsCache } from './groupSubscriptionsCache'
import { groupFilterStateCache } from './groupFilterState'
import { getCachedPersonalGroupId, setCachedPersonalGroupId } from './personalGroupCache'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { readAllOfflineSnapshots, readOfflineSession, saveOfflineSession, writeOfflineSnapshot } from './offlineDb'

const { mockSignOut } = vi.hoisted(() => ({
  mockSignOut: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: {
    auth: {
      signOut: mockSignOut,
    },
  },
}))

beforeEach(() => {
  mockSignOut.mockReset().mockResolvedValue({ error: null })
  clearAllLruCaches()
  sessionStorage.clear()
})

describe('signOutAndClearCaches', () => {
  it('clears every known cache, future caches, sessionStorage mirrors, and personalGroupId on sign-out', async () => {
    const futureCache = createLruCache(2, 'spesa-cache-future-feature')

    // Populate every cache in the app (both previously cleared and previously missed)
    groupViewCache.set('g1', { group: { name: 'Trip' } })
    accountStatsPayloadCache.set('u1|UTC', { payload: { days: [] } })
    groupStatsPayloadCache.set('g1|UTC', { payload: { days: [] } })
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, [{ id: 'g1' }])
    avatarIconCache.set(ACCOUNT_AVATAR_ICON_CACHE_KEY, 'cat')
    budgetsCache.set(BUDGETS_CACHE_KEY, { budgets: [{ category: 'Food', limit: 200 }] })
    settingsGroupsCache.set(SETTINGS_GROUPS_CACHE_KEY, [{ id: 'g1', name: 'Trip' }])
    groupCategoriesCache.set('g1', [{ id: 'c1', name: 'Food' }])
    groupRosterCache.set('g1', { members: [{ id: 'm1', name: 'Alice' }] })
    groupSubscriptionsCache.set('g1', { templates: [{ id: 's1' }] })
    groupFilterStateCache.set('g1', { searchQuery: 'pizza', searchOpen: true })
    futureCache.set('mine', { privateData: true })
    setCachedPersonalGroupId('personal-group-user-1')

    const storageKeys = [
      'spesa-cache-budgets',
      'spesa-cache-settings-groups',
      'spesa-cache-group-categories-tab',
      'spesa-cache-group-roster',
      'spesa-cache-group-subscriptions-tab',
      'spesa-cache-group-view',
      'spesa-cache-group-stats',
      'spesa-cache-stats-account',
      'spesa-cache-stats-group',
      'spesa-cache-groups-list',
      'spesa-cache-avatar-icon',
      'spesa-cache-future-feature',
    ]
    for (const key of storageKeys) {
      sessionStorage.setItem(key, JSON.stringify({ seeded: true }))
    }

    await signOutAndClearCaches()

    expect(mockSignOut).toHaveBeenCalledTimes(1)

    // In-memory checks
    expect(groupViewCache.get('g1')).toBeUndefined()
    expect(accountStatsPayloadCache.get('u1|UTC')).toBeUndefined()
    expect(groupStatsPayloadCache.get('g1|UTC')).toBeUndefined()
    expect(groupsListCache.get(GROUPS_LIST_CACHE_KEY)).toBeUndefined()
    expect(avatarIconCache.get(ACCOUNT_AVATAR_ICON_CACHE_KEY)).toBeUndefined()
    expect(budgetsCache.get(BUDGETS_CACHE_KEY)).toBeUndefined()
    expect(settingsGroupsCache.get(SETTINGS_GROUPS_CACHE_KEY)).toBeUndefined()
    expect(groupCategoriesCache.get('g1')).toBeUndefined()
    expect(groupRosterCache.get('g1')).toBeUndefined()
    expect(groupSubscriptionsCache.get('g1')).toBeUndefined()
    expect(groupFilterStateCache.get('g1')).toBeUndefined()
    expect(futureCache.get('mine')).toBeUndefined()
    expect(getCachedPersonalGroupId()).toBeNull()

    // sessionStorage mirror checks: every registered cache's storage key must be removed
    for (const key of storageKeys) {
      expect(sessionStorage.getItem(key)).toBeNull()
    }
  })

  it('clears caches before/despite supabase.auth.signOut returning an error', async () => {
    mockSignOut.mockResolvedValueOnce({ error: { message: 'Network unreachable' } })
    budgetsCache.set(BUDGETS_CACHE_KEY, { budgets: [{ id: 'b1' }] })
    settingsGroupsCache.set(SETTINGS_GROUPS_CACHE_KEY, [{ id: 'g1' }])
    setCachedPersonalGroupId('personal-1')

    await expect(signOutAndClearCaches()).rejects.toThrow('Network unreachable')

    expect(budgetsCache.get(BUDGETS_CACHE_KEY)).toBeUndefined()
    expect(settingsGroupsCache.get(SETTINGS_GROUPS_CACHE_KEY)).toBeUndefined()
    expect(getCachedPersonalGroupId()).toBeNull()
  })

  it("removes a persisted cache whose module hasn't loaded yet, and leaves other keys alone", async () => {
    sessionStorage.setItem('spesa-cache-not-loaded-yet', JSON.stringify([['mine', { secret: 1 }]]))
    sessionStorage.setItem('unrelated', 'keep')
    await signOutAndClearCaches()
    expect(sessionStorage.getItem('spesa-cache-not-loaded-yet')).toBeNull()
    expect(sessionStorage.getItem('unrelated')).toBe('keep')
  })

  it('wipes all IndexedDB offline snapshots and offline session before calling signOut', async () => {
    const originalIdb = globalThis.indexedDB
    globalThis.indexedDB = createFakeIndexedDb()
    try {
      await writeOfflineSnapshot('user-1', 'spesa-cache-groups-list', 'all', [{ id: 'g1' }])
      await saveOfflineSession({ id: 'user-1', email: 'u1@example.com' })

      await signOutAndClearCaches()

      expect(await readAllOfflineSnapshots('user-1')).toEqual([])
      expect(await readOfflineSession()).toBeNull()
    } finally {
      globalThis.indexedDB = originalIdb
    }
  })

  it('signs out locally and clears IndexedDB when offline', async () => {
    const originalIdb = globalThis.indexedDB
    const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
    globalThis.indexedDB = createFakeIndexedDb()
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
    try {
      await writeOfflineSnapshot('user-1', 'spesa-cache-groups-list', 'all', [{ id: 'g1' }])
      await signOutAndClearCaches()
      expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
      expect(await readAllOfflineSnapshots('user-1')).toEqual([])
    } finally {
      globalThis.indexedDB = originalIdb
      if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
    }
  })
})
