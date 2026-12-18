import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeProvider } from './ThemeProvider'
import { useTheme } from './ThemeContext'
import { CurrencyProvider } from './CurrencyProvider'
import { useCurrency } from './CurrencyContext'
import { AuthProvider } from './AuthProvider'
import { useAuth } from './AuthContext'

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
  localStorage.clear()
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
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

describe('context split exports', () => {
  it('exports hooks from *Context.js and providers from *Provider.jsx', () => {
    expect(typeof useTheme).toBe('function')
    expect(typeof ThemeProvider).toBe('function')
    expect(typeof useCurrency).toBe('function')
    expect(typeof CurrencyProvider).toBe('function')
    expect(typeof useAuth).toBe('function')
    expect(typeof AuthProvider).toBe('function')
  })
})

describe('CurrencyProvider / useCurrency memoization', () => {
  it('keeps context value, format, and setters referentially stable across unrelated parent re-renders', async () => {
    const snapshots = []

    function Consumer() {
      const ctx = useCurrency()
      snapshots.push(ctx)
      return <span data-testid="formatted">{ctx.format(12.5)}</span>
    }

    function Harness() {
      const [tick, setTick] = useState(0)
      return (
        <div>
          <button type="button" onClick={() => setTick((t) => t + 1)}>
            Rerender {tick}
          </button>
          <CurrencyProvider>
            <Consumer />
          </CurrencyProvider>
        </div>
      )
    }

    const user = userEvent.setup()
    render(<Harness />)
    expect(snapshots).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: /Rerender/ }))
    await user.click(screen.getByRole('button', { name: /Rerender/ }))

    expect(snapshots.length).toBeGreaterThanOrEqual(3)
    expect(snapshots[1]).toBe(snapshots[0])
    expect(snapshots[2]).toBe(snapshots[0])
    expect(snapshots[1].format).toBe(snapshots[0].format)

    for (const [key, fn] of Object.entries(snapshots[0])) {
      if (typeof fn === 'function') {
        expect(snapshots[1][key]).toBe(fn)
        expect(snapshots[2][key]).toBe(fn)
      }
    }
  })

  it('updates format when the currency changes and stays memoized on subsequent parent re-renders', async () => {
    const snapshots = []

    function Consumer() {
      const ctx = useCurrency()
      snapshots.push(ctx)
      const setter = Object.entries(ctx).find(([k, v]) => k !== 'format' && typeof v === 'function')?.[1]
      return (
        <div>
          <span data-testid="formatted">{ctx.format(10)}</span>
          <button type="button" onClick={() => setter?.('USD')}>
            Switch USD
          </button>
        </div>
      )
    }

    function Harness() {
      const [tick, setTick] = useState(0)
      return (
        <div>
          <button type="button" onClick={() => setTick((t) => t + 1)}>
            Rerender {tick}
          </button>
          <CurrencyProvider>
            <Consumer />
          </CurrencyProvider>
        </div>
      )
    }

    const user = userEvent.setup()
    render(<Harness />)
    const beforeText = screen.getByTestId('formatted').textContent
    const initialCtx = snapshots[snapshots.length - 1]

    await user.click(screen.getByRole('button', { name: 'Switch USD' }))

    const afterText = screen.getByTestId('formatted').textContent
    const afterSwitchCtx = snapshots[snapshots.length - 1]
    expect(afterText).not.toBe(beforeText)
    expect(afterText).toMatch(/\$|USD/)
    expect(afterSwitchCtx).not.toBe(initialCtx)
    expect(afterSwitchCtx.format).not.toBe(initialCtx.format)

    // Unrelated parent re-render after switching must keep the new value stable.
    await user.click(screen.getByRole('button', { name: /Rerender/ }))
    const afterRerenderCtx = snapshots[snapshots.length - 1]
    expect(afterRerenderCtx).toBe(afterSwitchCtx)
    expect(afterRerenderCtx.format).toBe(afterSwitchCtx.format)
  })
})

describe('ThemeProvider / useTheme memoization', () => {
  it('keeps context value and function references stable across unrelated parent re-renders', async () => {
    const snapshots = []

    function Consumer() {
      const ctx = useTheme()
      snapshots.push(ctx)
      return <span data-testid="theme">{String(ctx.theme ?? ctx.resolvedTheme ?? '')}</span>
    }

    function Harness() {
      const [tick, setTick] = useState(0)
      return (
        <div>
          <button type="button" onClick={() => setTick((t) => t + 1)}>
            Rerender {tick}
          </button>
          <ThemeProvider>
            <Consumer />
          </ThemeProvider>
        </div>
      )
    }

    const user = userEvent.setup()
    render(<Harness />)
    const first = snapshots[snapshots.length - 1]

    await user.click(screen.getByRole('button', { name: /Rerender/ }))
    const second = snapshots[snapshots.length - 1]

    await user.click(screen.getByRole('button', { name: /Rerender/ }))
    const third = snapshots[snapshots.length - 1]

    expect(second).toBe(first)
    expect(third).toBe(first)
    for (const [key, fn] of Object.entries(first)) {
      if (typeof fn === 'function') {
        expect(second[key]).toBe(fn)
        expect(third[key]).toBe(fn)
      }
    }
  })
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
