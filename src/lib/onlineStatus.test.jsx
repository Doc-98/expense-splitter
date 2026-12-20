import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import {
  clearAllOfflineData,
  setActiveOfflineUser,
  setCachedOfflineLastUpdated,
  writeOfflineSnapshot,
} from './offlineDb'
import {
  OFFLINE_READ_ONLY_MESSAGE,
  isNavigatorOnline,
  isNetworkAuthError,
  useOnlineStatus,
} from './onlineStatus'

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
}

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser(null)
  setCachedOfflineLastUpdated(null)
  setOnline(true)
})

afterEach(async () => {
  await clearAllOfflineData()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
})

describe('onlineStatus constants and helpers', () => {
  it('exports the documented read-only message and mirrors navigator.onLine', () => {
    expect(OFFLINE_READ_ONLY_MESSAGE).toBe("You're offline — reconnect to make changes.")
    setOnline(true)
    expect(isNavigatorOnline()).toBe(true)
    setOnline(false)
    expect(isNavigatorOnline()).toBe(false)
  })

  it('classifies network/retryable auth errors separately from server errors', () => {
    expect(isNetworkAuthError(null)).toBe(false)
    expect(isNetworkAuthError(new Error('Server rejected sign-out'))).toBe(false)
    expect(isNetworkAuthError(new TypeError('Failed to fetch'))).toBe(true)
    expect(isNetworkAuthError({ name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 })).toBe(true)
    expect(isNetworkAuthError({ message: 'Load failed' })).toBe(true)
    expect(isNetworkAuthError({ message: 'NetworkError when attempting to fetch resource.' })).toBe(true)
  })
})

describe('useOnlineStatus', () => {
  it('reflects initial online/offline state and updates immediately on window events', () => {
    const { result } = renderHook(() => useOnlineStatus())
    expect(result.current.isOnline).toBe(true)
    expect(result.current.lastUpdated).toBeNull()

    act(() => {
      setOnline(false)
      window.dispatchEvent(new Event('offline'))
    })
    expect(result.current.isOnline).toBe(false)

    act(() => {
      setOnline(true)
      window.dispatchEvent(new Event('online'))
    })
    expect(result.current.isOnline).toBe(true)
  })

  it('starts offline when navigator.onLine is false and stops listening after unmount', () => {
    setOnline(false)
    const { result, unmount } = renderHook(() => useOnlineStatus())
    expect(result.current.isOnline).toBe(false)

    unmount()
    act(() => {
      setOnline(true)
      window.dispatchEvent(new Event('online'))
    })
    expect(result.current.isOnline).toBe(false)
  })

  it('exposes the last-updated timestamp published by offline writes for the active user', async () => {
    setActiveOfflineUser('user-a')
    const { result } = renderHook(() => useOnlineStatus())
    await act(async () => {
      await writeOfflineSnapshot('user-a', 'ns', 'k', { a: 1 }, 123456)
    })
    expect(result.current.lastUpdated).toBe(123456)
  })
})
