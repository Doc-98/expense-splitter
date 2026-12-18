import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createLruCache, clearAllLruCaches } from './lruCache'
import { signOutAndClearCaches } from './signOut'
import { groupViewCache } from './groupViewCache'
import { groupStatsCache } from './groupStatsCache'
import { accountStatsCache } from './accountStatsCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from './groupsListCache'
import { avatarIconCache, ACCOUNT_AVATAR_ICON_CACHE_KEY } from './avatarIconCache'
import { budgetsCache, BUDGETS_CACHE_KEY } from './budgetsCache'
import { settingsGroupsCache, SETTINGS_GROUPS_CACHE_KEY } from './settingsGroupsCache'
import { groupCategoriesCache } from './groupCategoriesCache'
import { groupRosterCache } from './groupRosterCache'
import { groupSubscriptionsCache } from './groupSubscriptionsCache'
import { groupFilterStateCache } from './groupFilterState'
import { getCachedPersonalGroupId, setCachedPersonalGroupId } from './personalGroupCache'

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

describe('lruCache registry & clearAllLruCaches (black-box)', () => {
  it('auto-registers every cache created via createLruCache and clears both memory and sessionStorage', () => {
    const cacheA = createLruCache(3, 'spesa-test-bb-a')
    const cacheB = createLruCache(3) // in-memory only

    cacheA.set('k1', { secret: 'user-a' })
    cacheB.set('k2', { searchQuery: 'rent' })
    // Seed sessionStorage directly in case persistence is debounced/deferred
    sessionStorage.setItem('spesa-test-bb-a', JSON.stringify([['k1', { secret: 'user-a' }]]))

    expect(cacheA.get('k1')).toEqual({ secret: 'user-a' })
    expect(cacheB.get('k2')).toEqual({ searchQuery: 'rent' })

    clearAllLruCaches()

    expect(cacheA.get('k1')).toBeUndefined()
    expect(cacheB.get('k2')).toBeUndefined()
    expect(sessionStorage.getItem('spesa-test-bb-a')).toBeNull()
  })

  it('preserves standard LRU eviction behavior after clearing', () => {
    const cache = createLruCache(2, 'spesa-test-bb-lru')
    cache.set('a', 1)
    cache.set('b', 2)
    cache.get('a') // promote 'a'
    cache.set('c', 3) // evicts 'b'

    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('a')).toBe(1)
    expect(cache.get('c')).toBe(3)

    clearAllLruCaches()
    expect(cache.get('a')).toBeUndefined()
    expect(cache.get('c')).toBeUndefined()

    // Still usable after clear
    cache.set('d', 4)
    expect(cache.get('d')).toBe(4)
  })
})

describe('signOutAndClearCaches (black-box)', () => {
  it('clears every known cache, future caches, sessionStorage mirrors, and personalGroupId on sign-out', async () => {
    const futureCache = createLruCache(2, 'spesa-cache-future-feature')

    // Populate every cache in the app (both previously cleared and previously missed)
    groupViewCache.set('g1', { group: { name: 'Trip' } })
    groupStatsCache.set('g1', { rawBills: [{ id: 'b1' }] })
    accountStatsCache.set('u1', { total: 100 })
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
      'spesa-cache-account-stats',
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
    expect(groupStatsCache.get('g1')).toBeUndefined()
    expect(accountStatsCache.get('u1')).toBeUndefined()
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
})
