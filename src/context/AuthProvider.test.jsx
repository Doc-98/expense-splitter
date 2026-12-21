import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthProvider } from './AuthProvider'
import { useAuth } from './AuthContext'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { clearAllOfflineData, saveOfflineSession, writeOfflineSnapshot } from '../lib/offlineDb'
import { OFFLINE_PROFILE_NS } from '../lib/offlineHydration'
import { clearOutboxMemoryState, enqueueBillDraft, OFFLINE_WIPED_NOTICE_KEY } from '../lib/offlineOutbox'
import { clearAllLruCaches } from '../lib/lruCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'

const { mockGetSession, mockOnAuthStateChange, mockSignOut, mockFrom } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockOnAuthStateChange: vi.fn(),
  mockSignOut: vi.fn(),
  mockFrom: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: mockGetSession,
      onAuthStateChange: mockOnAuthStateChange,
      signOut: mockSignOut,
    },
    from: mockFrom,
  },
}))

function makeProfileQuery(displayName = 'Alice') {
  const result = Promise.resolve({ data: { display_name: displayName }, error: null })
  const chain = {
    select: () => chain,
    eq: () => chain,
    single: () => result,
    maybeSingle: () => result,
  }
  return chain
}

beforeEach(() => {
  mockGetSession.mockReset().mockResolvedValue({ data: { session: null }, error: null })
  mockOnAuthStateChange.mockReset().mockReturnValue({
    data: { subscription: { unsubscribe: vi.fn() } },
  })
  mockSignOut.mockReset().mockResolvedValue({ error: null })
  mockFrom.mockReset().mockImplementation(() => makeProfileQuery())
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AuthProvider / useAuth memoization', () => {
  it('keeps context value and action callbacks referentially stable across unrelated parent re-renders (signed out)', async () => {
    const snapshots = []

    function Consumer() {
      const ctx = useAuth()
      snapshots.push(ctx)
      return <span data-testid="auth-state">{ctx.loading ? 'loading' : ctx.user ? 'in' : 'out'}</span>
    }

    function Harness() {
      const [tick, setTick] = useState(0)
      return (
        <div>
          <button type="button" onClick={() => setTick((t) => t + 1)}>
            Rerender {tick}
          </button>
          <AuthProvider>
            <Consumer />
          </AuthProvider>
        </div>
      )
    }

    const user = userEvent.setup()
    render(<Harness />)
    await waitFor(() => expect(screen.getByTestId('auth-state')).toHaveTextContent('out'))

    const settled = snapshots[snapshots.length - 1]

    await user.click(screen.getByRole('button', { name: /Rerender/ }))
    const afterOne = snapshots[snapshots.length - 1]

    await user.click(screen.getByRole('button', { name: /Rerender/ }))
    const afterTwo = snapshots[snapshots.length - 1]

    expect(afterOne).toBe(settled)
    expect(afterTwo).toBe(settled)
    for (const [key, fn] of Object.entries(settled)) {
      if (typeof fn === 'function') {
        expect(afterOne[key]).toBe(fn)
        expect(afterTwo[key]).toBe(fn)
      }
    }
  })

  it('keeps context value referentially stable across parent re-renders when signed in', async () => {
    mockGetSession.mockResolvedValue({
      data: { session: { user: { id: 'user-1', email: 'alice@example.com' } } },
      error: null,
    })

    const snapshots = []

    function Consumer() {
      const ctx = useAuth()
      snapshots.push(ctx)
      return <span data-testid="auth-user">{ctx.displayName || ctx.user?.id || 'none'}</span>
    }

    function Harness() {
      const [tick, setTick] = useState(0)
      return (
        <div>
          <button type="button" onClick={() => setTick((t) => t + 1)}>
            Rerender {tick}
          </button>
          <AuthProvider>
            <Consumer />
          </AuthProvider>
        </div>
      )
    }

    const user = userEvent.setup()
    render(<Harness />)
    await waitFor(() => expect(screen.getByTestId('auth-user')).toHaveTextContent('Alice'))

    // Allow any microtasks to settle before taking baseline.
    await act(async () => {})
    const settled = snapshots[snapshots.length - 1]

    await user.click(screen.getByRole('button', { name: /Rerender/ }))
    const afterRerender = snapshots[snapshots.length - 1]

    expect(afterRerender).toBe(settled)
  })
})

describe('AuthProvider offline session restoration', () => {
  it('restores offline read-only session and hydrates user IndexedDB caches when reopening offline after token expiry', async () => {
    const originalIdb = globalThis.indexedDB
    const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
    globalThis.indexedDB = createFakeIndexedDb()
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
    clearAllLruCaches()

    try {
      await saveOfflineSession({ id: 'user-offline', email: 'off@example.com' })
      await writeOfflineSnapshot('user-offline', OFFLINE_PROFILE_NS, 'displayName', 'Marta', 1000)
      await writeOfflineSnapshot('user-offline', 'spesa-cache-groups-list', GROUPS_LIST_CACHE_KEY, [{ id: 'g1', name: 'Ski' }], 2000)

      mockGetSession.mockResolvedValue({
        data: { session: null },
        error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' },
      })

      function Consumer() {
        const { user, displayName } = useAuth()
        return <span data-testid="offline-auth">{user ? `${user.id}:${displayName}` : 'none'}</span>
      }

      render(
        <AuthProvider>
          <Consumer />
        </AuthProvider>
      )

      await waitFor(() => expect(screen.getByTestId('offline-auth')).toHaveTextContent('user-offline:Marta'))
      expect(groupsListCache.get(GROUPS_LIST_CACHE_KEY)).toEqual([{ id: 'g1', name: 'Ski' }])
    } finally {
      await clearAllOfflineData()
      clearAllLruCaches()
      globalThis.indexedDB = originalIdb
      if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
      else delete window.navigator.onLine
    }
  })

  it('revalidates an offline fallback session on reconnect — refreshing if valid, wiping and signing out if revoked', async () => {
    const originalIdb = globalThis.indexedDB
    const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
    globalThis.indexedDB = createFakeIndexedDb()
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
    clearAllLruCaches()

    try {
      await saveOfflineSession({ id: 'user-revoked', email: 'rev@example.com' })
      await writeOfflineSnapshot('user-revoked', 'spesa-cache-groups-list', GROUPS_LIST_CACHE_KEY, [{ id: 'g1', name: 'Secret' }], 2000)
      await enqueueBillDraft({ userId: 'user-revoked', groupId: 'g1', title: 'Draft lost on revoke', amount: 11 })
      sessionStorage.removeItem(OFFLINE_WIPED_NOTICE_KEY)

      mockGetSession
        .mockResolvedValueOnce({
          data: { session: null },
          error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' },
        })
        // Reconnect returns null session with no network error (revoked)
        .mockResolvedValueOnce({ data: { session: null }, error: null })

      function Consumer() {
        const { user } = useAuth()
        return <span data-testid="revoked-auth">{user ? user.id : 'signed-out'}</span>
      }

      render(
        <AuthProvider>
          <Consumer />
        </AuthProvider>
      )

      await waitFor(() => expect(screen.getByTestId('revoked-auth')).toHaveTextContent('user-revoked'))
      expect(groupsListCache.get(GROUPS_LIST_CACHE_KEY)).toEqual([{ id: 'g1', name: 'Secret' }])

      await act(async () => {
        Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true })
        window.dispatchEvent(new Event('online'))
      })

      await waitFor(() => expect(screen.getByTestId('revoked-auth')).toHaveTextContent('signed-out'))
      expect(groupsListCache.get(GROUPS_LIST_CACHE_KEY)).toBeUndefined()
      expect(globalThis.indexedDB._rawRecords('spesa-offline', 'snapshots')).toEqual([])
      expect(globalThis.indexedDB._rawRecords('spesa-offline', 'outbox')).toEqual([])
      expect(sessionStorage.getItem(OFFLINE_WIPED_NOTICE_KEY)).toBe('1')
    } finally {
      await clearAllOfflineData()
      clearOutboxMemoryState()
      sessionStorage.removeItem(OFFLINE_WIPED_NOTICE_KEY)
      clearAllLruCaches()
      globalThis.indexedDB = originalIdb
      if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
      else delete window.navigator.onLine
    }
  })
})
