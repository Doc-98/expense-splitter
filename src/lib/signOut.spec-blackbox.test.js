import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { signOutAndClearCaches } from './signOut'
import { getCachedPersonalGroupId, setCachedPersonalGroupId } from './personalGroupCache'

const { mockSignOut, mockUnsubscribe, supabase } = vi.hoisted(() => {
  const mockSignOut = vi.fn()
  return { mockSignOut, mockUnsubscribe: vi.fn(), supabase: { auth: { signOut: mockSignOut } } }
})
vi.mock('../supabaseClient', () => ({ supabase }))
vi.mock('./pushNotifications', () => ({ unsubscribeCurrentDevice: mockUnsubscribe }))

beforeEach(() => {
  mockSignOut.mockReset().mockResolvedValue({ error: null })
  mockUnsubscribe.mockReset().mockResolvedValue(true)
  setCachedPersonalGroupId('personal-1')
})
afterEach(() => vi.restoreAllMocks())

describe('signOutAndClearCaches and push', () => {
  it('finishes unsubscribing before wiping caches and signing out', async () => {
    let cacheDuring = 'unset'
    let signOutCallsDuring = -1
    mockUnsubscribe.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 20))
      cacheDuring = getCachedPersonalGroupId()
      signOutCallsDuring = mockSignOut.mock.calls.length
      return true
    })
    await signOutAndClearCaches()
    expect(mockUnsubscribe).toHaveBeenCalledWith(expect.objectContaining({ supabase, isOnline: true }))
    expect(cacheDuring).toBe('personal-1')
    expect(signOutCallsDuring).toBe(0)
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(getCachedPersonalGroupId()).toBeNull()
  })
  it.each([
    ['rejects', () => Promise.reject(new Error('push boom'))],
    [
      'throws synchronously',
      () => {
        throw new Error('push boom')
      },
    ],
  ])('still signs out when unsubscribe %s', async (_name, impl) => {
    mockUnsubscribe.mockImplementation(impl)
    await expect(signOutAndClearCaches()).resolves.not.toThrow()
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(getCachedPersonalGroupId()).toBeNull()
  })
  it('unsubscribes with isOnline false when offline', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    await signOutAndClearCaches()
    expect(mockUnsubscribe).toHaveBeenCalledWith(expect.objectContaining({ isOnline: false }))
    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
  })
})
