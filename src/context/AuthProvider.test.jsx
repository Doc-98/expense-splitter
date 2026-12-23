import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthProvider } from './AuthProvider'
import { useAuth } from './AuthContext'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { clearAllOfflineData, readOutboxEntries, saveOfflineSession, writeOfflineSnapshot } from '../lib/offlineDb'
import { OFFLINE_PROFILE_NS } from '../lib/offlineHydration'
import { clearOutboxMemoryState, enqueueBillDraft, OFFLINE_WIPED_NOTICE_KEY } from '../lib/offlineOutbox'
import { signOutAndClearCaches } from '../lib/signOut'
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
      expect(sessionStorage.getItem(OFFLINE_WIPED_NOTICE_KEY)).not.toMatch(/user-revoked|rev@|Draft lost/i)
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

  // The connection can return while the offline session is still being restored,
  // before anything listens for `online`: that event must not be lost.
  it.each([
    ['refreshes the session', { data: { session: { user: { id: 'u-gap' } } }, error: null }, 'live:u-gap'],
    ['signs out if it was revoked', { data: { session: null }, error: { name: 'AuthApiError', status: 400 } }, 'out'],
    [
      'stays in offline mode, without retrying in a loop, if the network still fails',
      { data: { session: null }, error: { name: 'AuthRetryableFetchError', status: 0 } },
      'offline:u-gap',
    ],
  ])('when the connection returns during startup: %s', async (_name, secondResult, expected) => {
    const originalIdb = globalThis.indexedDB
    const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
    globalThis.indexedDB = createFakeIndexedDb()
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
    clearAllLruCaches()

    function Who() {
      const { user, session } = useAuth()
      if (!user) return <span data-testid="gap">{session === undefined ? 'checking' : 'out'}</span>
      return <span data-testid="gap">{`${session.isOfflineFallback ? 'offline' : 'live'}:${user.id}`}</span>
    }

    try {
      await saveOfflineSession({ id: 'u-gap', email: 'gap@example.com' })
      let failFirstCall
      mockGetSession
        .mockReset()
        .mockReturnValueOnce(new Promise((resolve) => { failFirstCall = resolve }))
        .mockResolvedValue(secondResult)

      render(
        <AuthProvider>
          <Who />
        </AuthProvider>
      )
      await act(async () => {
        Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true })
        window.dispatchEvent(new Event('online'))
      })
      await act(async () => {
        failFirstCall({ data: { session: null }, error: { name: 'AuthRetryableFetchError', status: 0 } })
      })

      await waitFor(() => expect(mockGetSession).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(screen.getByTestId('gap')).toHaveTextContent(expected))
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
      expect(screen.getByTestId('gap')).toHaveTextContent(expected)
      expect(mockGetSession).toHaveBeenCalledTimes(2)
    } finally {
      await clearAllOfflineData()
      clearAllLruCaches()
      globalThis.indexedDB = originalIdb
      if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
      else delete window.navigator.onLine
    }
  })

  it('sets no wiped notice when revoked with zero drafts and keeps drafts on a network error', async () => {
    const originalIdb = globalThis.indexedDB
    const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
    globalThis.indexedDB = createFakeIndexedDb()
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
    sessionStorage.clear()
    clearAllLruCaches()

    const NETWORK = { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 }
    const REVOKED = { name: 'AuthApiError', message: 'Invalid Refresh Token: Refresh Token Not Found', status: 400 }

    function Who() {
      const { user } = useAuth()
      return <span data-testid="who">{user ? `in:${user.id}` : 'out'}</span>
    }

    try {
      // 1. Revoked with NO drafts -> no notice flag
      await saveOfflineSession({ id: 'u-empty', email: 'empty@example.com' })
      mockGetSession
        .mockResolvedValueOnce({ data: { session: null }, error: NETWORK })
        .mockResolvedValueOnce({ data: { session: null }, error: REVOKED })

      const first = render(
        <AuthProvider>
          <Who />
        </AuthProvider>
      )
      await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('in:u-empty'))
      await act(async () => {
        Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true })
        window.dispatchEvent(new Event('online'))
      })
      await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('out'))
      expect(sessionStorage.getItem(OFFLINE_WIPED_NOTICE_KEY)).toBeNull()
      first.unmount()

      // 2. Network error on reconnect -> keeps drafts and offline session
      Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
      await saveOfflineSession({ id: 'u-net', email: 'net@example.com' })
      await enqueueBillDraft({ userId: 'u-net', groupId: 'g1', title: 'Keep me' })
      mockGetSession
        .mockResolvedValueOnce({ data: { session: null }, error: NETWORK })
        .mockResolvedValueOnce({ data: { session: null }, error: NETWORK })

      render(
        <AuthProvider>
          <Who />
        </AuthProvider>
      )
      await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('in:u-net'))
      await act(async () => {
        Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true })
        window.dispatchEvent(new Event('online'))
      })
      await new Promise((r) => setTimeout(r, 30))
      expect(screen.getByTestId('who')).toHaveTextContent('in:u-net')
      expect(await readOutboxEntries('u-net')).toHaveLength(1)
      expect(sessionStorage.getItem(OFFLINE_WIPED_NOTICE_KEY)).toBeNull()
    } finally {
      await clearAllOfflineData()
      clearOutboxMemoryState()
      sessionStorage.clear()
      clearAllLruCaches()
      globalThis.indexedDB = originalIdb
      if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
      else delete window.navigator.onLine
    }
  })

  it('sets wiped notice when GoTrue emits SIGNED_OUT before getSession resolves on a revoked token, but skips notice on deliberate sign-out', async () => {
    const originalIdb = globalThis.indexedDB
    const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
    globalThis.indexedDB = createFakeIndexedDb()
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
    sessionStorage.clear()
    clearAllLruCaches()

    let authCallback = null
    mockOnAuthStateChange.mockImplementation((cb) => {
      authCallback = cb
      return { data: { subscription: { unsubscribe: vi.fn() } } }
    })

    function Who() {
      const { user } = useAuth()
      return <span data-testid="who-ev">{user ? `in:${user.id}` : 'out'}</span>
    }

    try {
      // 1. Unexpected revocation: SIGNED_OUT fires BEFORE getSession() resolves
      await saveOfflineSession({ id: 'u-so', email: 'so@example.com' })
      await enqueueBillDraft({ userId: 'u-so', groupId: 'g1', title: 'Lost on SIGNED_OUT' })
      mockGetSession
        .mockResolvedValueOnce({ data: { session: null }, error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' } })
        .mockImplementationOnce(async () => {
          authCallback?.('SIGNED_OUT', null)
          return { data: { session: null }, error: { name: 'AuthApiError', message: 'Invalid Refresh Token', status: 400 } }
        })

      const view = render(
        <AuthProvider>
          <Who />
        </AuthProvider>
      )
      await waitFor(() => expect(screen.getByTestId('who-ev')).toHaveTextContent('in:u-so'))

      await act(async () => {
        Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true })
        window.dispatchEvent(new Event('online'))
      })
      await waitFor(() => expect(screen.getByTestId('who-ev')).toHaveTextContent('out'))
      await waitFor(() => expect(sessionStorage.getItem(OFFLINE_WIPED_NOTICE_KEY)).toBe('1'))
      expect(await readOutboxEntries('u-so')).toEqual([])
      view.unmount()

      // 2. Deliberate sign-out via signOutAndClearCaches must NOT set the notice
      sessionStorage.clear()
      mockGetSession.mockResolvedValueOnce({ data: { session: { user: { id: 'u-delib', email: 'd@example.com' } } }, error: null })
      mockSignOut.mockImplementationOnce(async () => {
        authCallback?.('SIGNED_OUT', null)
        return { error: null }
      })

      render(
        <AuthProvider>
          <Who />
        </AuthProvider>
      )
      await waitFor(() => expect(screen.getByTestId('who-ev')).toHaveTextContent('in:u-delib'))
      await enqueueBillDraft({ userId: 'u-delib', groupId: 'g1', title: 'Deliberately deleted' })
      await act(async () => {
        await signOutAndClearCaches()
      })
      await waitFor(() => expect(screen.getByTestId('who-ev')).toHaveTextContent('out'))
      expect(sessionStorage.getItem(OFFLINE_WIPED_NOTICE_KEY)).toBeNull()
    } finally {
      await clearAllOfflineData()
      clearOutboxMemoryState()
      sessionStorage.clear()
      clearAllLruCaches()
      globalThis.indexedDB = originalIdb
      if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
      else delete window.navigator.onLine
    }
  })

  it('unsubscribes push locally when SIGNED_OUT fires (e.g. remote sign-out)', async () => {
    let authCallback = null
    mockOnAuthStateChange.mockImplementation((cb) => {
      authCallback = cb
      return { data: { subscription: { unsubscribe: vi.fn() } } }
    })
    const unsubscribe = vi.fn().mockResolvedValue(true)
    const originalSw = Object.getOwnPropertyDescriptor(window.navigator, 'serviceWorker')
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: vi.fn().mockResolvedValue({
          pushManager: {
            getSubscription: vi.fn().mockResolvedValue({
              endpoint: 'https://push.example/remote-revoked',
              unsubscribe,
            }),
          },
        }),
      },
    })

    try {
      render(
        <AuthProvider>
          <span />
        </AuthProvider>
      )
      await waitFor(() => expect(authCallback).toBeTypeOf('function'))
      await act(async () => {
        authCallback('SIGNED_OUT', null)
      })
      await waitFor(() => expect(unsubscribe).toHaveBeenCalledTimes(1))
    } finally {
      if (originalSw) Object.defineProperty(window.navigator, 'serviceWorker', originalSw)
      else delete window.navigator.serviceWorker
    }
  })
})
