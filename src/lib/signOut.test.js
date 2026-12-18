import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSignOut } = vi.hoisted(() => ({ mockSignOut: vi.fn() }))
vi.mock('../supabaseClient', () => ({ supabase: { auth: { signOut: mockSignOut } } }))

import { signOutAndClearCaches } from './signOut'
import { createLruCache } from './lruCache'
import { budgetsCache } from './budgetsCache'
import { settingsGroupsCache } from './settingsGroupsCache'
import { groupCategoriesCache } from './groupCategoriesCache'
import { groupRosterCache } from './groupRosterCache'
import { groupSubscriptionsCache } from './groupSubscriptionsCache'
import { groupFilterStateCache } from './groupFilterState'
import { groupViewCache } from './groupViewCache'
import { groupStatsCache } from './groupStatsCache'
import { accountStatsCache } from './accountStatsCache'
import { groupsListCache } from './groupsListCache'
import { avatarIconCache } from './avatarIconCache'

describe('signOutAndClearCaches', () => {
  beforeEach(() => {
    mockSignOut.mockReset().mockResolvedValue({ error: null })
    sessionStorage.clear()
  })

  it('clears every LRU cache, including ones created after this module loaded', async () => {
    const caches = [
      budgetsCache,
      settingsGroupsCache,
      groupCategoriesCache,
      groupRosterCache,
      groupSubscriptionsCache,
      groupFilterStateCache,
      groupViewCache,
      groupStatsCache,
      accountStatsCache,
      groupsListCache,
      avatarIconCache,
      createLruCache(3),
    ]
    caches.forEach((c, i) => c.set('mine', { i }))
    await signOutAndClearCaches()
    for (const c of caches) expect(c.get('mine')).toBeUndefined()
    expect(mockSignOut).toHaveBeenCalledTimes(1)
  })

  it("removes persisted caches whose module hasn't been loaded yet", async () => {
    sessionStorage.setItem('spesa-cache-not-loaded-yet', JSON.stringify([['mine', { secret: 1 }]]))
    sessionStorage.setItem('unrelated', 'keep')
    await signOutAndClearCaches()
    expect(sessionStorage.getItem('spesa-cache-not-loaded-yet')).toBeNull()
    expect(sessionStorage.getItem('unrelated')).toBe('keep')
  })

  it('still throws when Supabase sign-out fails, after clearing', async () => {
    groupViewCache.set('g', 1)
    mockSignOut.mockResolvedValue({ error: new Error('offline') })
    await expect(signOutAndClearCaches()).rejects.toThrow('offline')
    expect(groupViewCache.get('g')).toBeUndefined()
  })
})
