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
import { renderHook } from '@testing-library/react'
import { announceAddedBill, useAddedBill } from './addedBill'
import { homeBalancesCache, HOME_BALANCES_KEY } from './homeBalances'
import { lastShownAmount, rememberAmount } from './rollingAmounts'
import { lastStorySeen, rememberStorySeen } from './storySeen'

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

  it('clears caches and IndexedDB before/despite supabase.auth.signOut returning a non-network error or rejecting', async () => {
    const originalIdb = globalThis.indexedDB
    globalThis.indexedDB = createFakeIndexedDb()
    try {
      mockSignOut.mockResolvedValueOnce({ error: { message: 'Server rejected sign-out' } })
      budgetsCache.set(BUDGETS_CACHE_KEY, { budgets: [{ id: 'b1' }] })
      settingsGroupsCache.set(SETTINGS_GROUPS_CACHE_KEY, [{ id: 'g1' }])
      setCachedPersonalGroupId('personal-1')
      await writeOfflineSnapshot('user-1', 'spesa-cache-groups-list', 'all', [{ id: 'g1' }])

      await expect(signOutAndClearCaches()).rejects.toThrow('Server rejected sign-out')

      expect(mockSignOut).toHaveBeenCalledTimes(1)
      expect(budgetsCache.get(BUDGETS_CACHE_KEY)).toBeUndefined()
      expect(settingsGroupsCache.get(SETTINGS_GROUPS_CACHE_KEY)).toBeUndefined()
      expect(getCachedPersonalGroupId()).toBeNull()
      expect(await readAllOfflineSnapshots('user-1')).toEqual([])

      // Rejected non-network error also wipes first
      mockSignOut.mockRejectedValueOnce(new Error('boom'))
      await writeOfflineSnapshot('user-1', 'spesa-cache-groups-list', 'all', [{ id: 'g2' }])
      await expect(signOutAndClearCaches()).rejects.toThrow('boom')
      expect(await readAllOfflineSnapshots('user-1')).toEqual([])
    } finally {
      globalThis.indexedDB = originalIdb
    }
  })

  it('forgets the added bill, the amounts last shown, the home balances and which story was opened', async () => {
    rememberStorySeen('2026-11')
    rememberAmount('home-EUR', '€5.00')
    announceAddedBill({ id: 'b1', groupId: 'g1', title: 'Pizza', total: 20 })
    homeBalancesCache.set(HOME_BALANCES_KEY, { totals: [] })
    await signOutAndClearCaches()
    expect(lastStorySeen()).toBeNull()
    expect(lastShownAmount('home-EUR')).toBeUndefined()
    expect(renderHook(() => useAddedBill('g1')).result.current).toBeNull()
    expect(homeBalancesCache.get(HOME_BALANCES_KEY)).toBeUndefined()
  })

  it("removes a persisted cache whose module hasn't loaded yet, and leaves other keys alone", async () => {
    sessionStorage.setItem('spesa-cache-not-loaded-yet', JSON.stringify([['mine', { secret: 1 }]]))
    sessionStorage.setItem('unrelated', 'keep')
    await signOutAndClearCaches()
    expect(sessionStorage.getItem('spesa-cache-not-loaded-yet')).toBeNull()
    expect(sessionStorage.getItem('unrelated')).toBe('keep')
  })

  it('wipes all IndexedDB offline snapshots (for every user) and offline session BEFORE calling signOut', async () => {
    const originalIdb = globalThis.indexedDB
    globalThis.indexedDB = createFakeIndexedDb()
    try {
      await writeOfflineSnapshot('user-1', 'spesa-cache-groups-list', 'all', [{ id: 'g1' }])
      await writeOfflineSnapshot('user-2', 'spesa-cache-groups-list', 'all', [{ id: 'g2' }])
      await saveOfflineSession({ id: 'user-1', email: 'u1@example.com' })
      setCachedPersonalGroupId('personal-1')

      let rawCountAtSignOutCall = -1
      let personalAtSignOutCall = 'unset'
      mockSignOut.mockImplementationOnce(async () => {
        rawCountAtSignOutCall = globalThis.indexedDB._rawRecords().length
        personalAtSignOutCall = getCachedPersonalGroupId()
        return { error: null }
      })

      await signOutAndClearCaches()

      expect(rawCountAtSignOutCall).toBe(0)
      expect(personalAtSignOutCall).toBeNull()
      expect(await readAllOfflineSnapshots('user-1')).toEqual([])
      expect(await readAllOfflineSnapshots('user-2')).toEqual([])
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
      else delete window.navigator.onLine
    }
  })

  it('falls back to scope local when online signOut hits a network rejection or AuthRetryableFetchError', async () => {
    const originalIdb = globalThis.indexedDB
    globalThis.indexedDB = createFakeIndexedDb()
    try {
      await writeOfflineSnapshot('user-1', 'spesa-cache-groups-list', 'all', [{ id: 'g1' }])
      mockSignOut.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({ error: null })

      await signOutAndClearCaches()
      expect(mockSignOut).toHaveBeenNthCalledWith(1)
      expect(mockSignOut).toHaveBeenNthCalledWith(2, { scope: 'local' })
      expect(await readAllOfflineSnapshots('user-1')).toEqual([])

      mockSignOut.mockReset()
      await writeOfflineSnapshot('user-1', 'spesa-cache-groups-list', 'all', [{ id: 'g2' }])
      mockSignOut
        .mockResolvedValueOnce({ error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 } })
        .mockResolvedValueOnce({ error: null })

      await signOutAndClearCaches()
      expect(mockSignOut).toHaveBeenNthCalledWith(1)
      expect(mockSignOut).toHaveBeenNthCalledWith(2, { scope: 'local' })
      expect(await readAllOfflineSnapshots('user-1')).toEqual([])
    } finally {
      globalThis.indexedDB = originalIdb
    }
  })

  it('still calls supabase.auth.signOut when indexedDB is unavailable or open fails', async () => {
    const originalIdb = globalThis.indexedDB
    try {
      for (const factory of [
        () => undefined,
        () => createFakeIndexedDb({ openMode: 'throw' }),
        () => createFakeIndexedDb({ openMode: 'error' }),
        () => createFakeIndexedDb({ openMode: 'blocked' }),
      ]) {
        mockSignOut.mockClear()
        globalThis.indexedDB = factory()
        setCachedPersonalGroupId('personal-A')
        await signOutAndClearCaches()
        expect(mockSignOut).toHaveBeenCalledTimes(1)
        expect(getCachedPersonalGroupId()).toBeNull()
      }
    } finally {
      globalThis.indexedDB = originalIdb
    }
  })

  it('unsubscribes this device push endpoint BEFORE wiping caches and signing out, and never blocks sign-out on push errors', async () => {
    let personalDuringUnsub = 'unset'
    let signOutCallsDuringUnsub = -1
    const unsubscribe = vi.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 15))
      personalDuringUnsub = getCachedPersonalGroupId()
      signOutCallsDuringUnsub = mockSignOut.mock.calls.length
      return true
    })
    const originalSw = Object.getOwnPropertyDescriptor(window.navigator, 'serviceWorker')
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: vi.fn().mockResolvedValue({
          pushManager: {
            getSubscription: vi.fn().mockResolvedValue({
              endpoint: 'https://push.example/device-signout',
              unsubscribe,
            }),
          },
        }),
      },
    })
    try {
      setCachedPersonalGroupId('personal-before-signout')
      await signOutAndClearCaches()
      expect(unsubscribe).toHaveBeenCalledTimes(1)
      expect(personalDuringUnsub).toBe('personal-before-signout')
      expect(signOutCallsDuringUnsub).toBe(0)
      expect(mockSignOut).toHaveBeenCalledTimes(1)
      expect(getCachedPersonalGroupId()).toBeNull()

      // Rejecting or synchronously throwing during push cleanup still completes sign-out
      mockSignOut.mockClear()
      unsubscribe.mockRejectedValueOnce(new Error('push boom'))
      await expect(signOutAndClearCaches()).resolves.not.toThrow()
      expect(mockSignOut).toHaveBeenCalledTimes(1)

      mockSignOut.mockClear()
      Object.defineProperty(window.navigator, 'serviceWorker', {
        configurable: true,
        value: {
          getRegistration: () => {
            throw new Error('sync boom')
          },
        },
      })
      await expect(signOutAndClearCaches()).resolves.not.toThrow()
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    } finally {
      if (originalSw) Object.defineProperty(window.navigator, 'serviceWorker', originalSw)
      else delete window.navigator.serviceWorker
    }
  })

  it('never hangs sign-out when no service worker is registered and container.ready never resolves', async () => {
    const originalSw = Object.getOwnPropertyDescriptor(window.navigator, 'serviceWorker')
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: vi.fn().mockResolvedValue(undefined),
        ready: new Promise(() => {}),
      },
    })
    try {
      await signOutAndClearCaches({ pushTimeoutMs: 50 })
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    } finally {
      if (originalSw) Object.defineProperty(window.navigator, 'serviceWorker', originalSw)
      else delete window.navigator.serviceWorker
    }
  })

  it('time-boxes a stalled push cleanup so sign-out still finishes promptly', async () => {
    const originalSw = Object.getOwnPropertyDescriptor(window.navigator, 'serviceWorker')
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: vi.fn().mockImplementation(() => new Promise(() => {})),
      },
    })
    try {
      await signOutAndClearCaches({ pushTimeoutMs: 25 })
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    } finally {
      if (originalSw) Object.defineProperty(window.navigator, 'serviceWorker', originalSw)
      else delete window.navigator.serviceWorker
    }
  })
})
