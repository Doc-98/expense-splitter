import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'

const {
  mockGetSession,
  mockOnAuthStateChange,
  mockSignOut,
  mockFrom,
  mockRpc,
  aboutSuspendControl,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockOnAuthStateChange: vi.fn(),
  mockSignOut: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  aboutSuspendControl: { promise: null, resolved: false },
}))

vi.mock('./components/PwaUpdater', () => ({
  default: () => null,
}))

vi.mock('./supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: mockGetSession,
      onAuthStateChange: mockOnAuthStateChange,
      signOut: mockSignOut,
    },
    from: mockFrom,
    rpc: mockRpc,
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    })),
    removeChannel: vi.fn(),
  },
}))

vi.mock('./pages/About', () => ({
  default: function ControlledSuspendingAbout() {
    if (aboutSuspendControl.promise && !aboutSuspendControl.resolved) {
      throw aboutSuspendControl.promise
    }
    return <main data-testid="about-page-loaded">About Spesa Content</main>
  },
}))

vi.mock('./pages/Login', () => ({
  default: function MockLogin() {
    return <main data-testid="login-page">Sign in screen</main>
  },
}))

import App from './App'

function makeProfileChain(displayName = 'Alice') {
  const resolved = Promise.resolve({ data: { display_name: displayName }, error: null })
  const chain = {
    select: () => chain,
    eq: () => chain,
    single: () => resolved,
    maybeSingle: () => resolved,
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
  aboutSuspendControl.promise = null
  aboutSuspendControl.resolved = false
  mockGetSession.mockReset().mockResolvedValue({
    data: { session: { user: { id: 'user-1', email: 'alice@example.com' } } },
    error: null,
  })
  mockOnAuthStateChange.mockReset().mockReturnValue({
    data: { subscription: { unsubscribe: vi.fn() } },
  })
  mockSignOut.mockReset().mockResolvedValue({ error: null })
  mockFrom.mockReset().mockImplementation(() => makeProfileChain('Alice'))
  mockRpc.mockReset().mockResolvedValue({ data: [], error: null })
})

afterEach(() => {
  window.history.pushState({}, '', '/')
  vi.restoreAllMocks()
})

describe('App — Suspense placement inside RequireAuth below AppHeader', () => {
  it('keeps AppHeader visible while a lazy secondary route is suspended, then renders the route once resolved', async () => {
    let releaseAbout
    aboutSuspendControl.promise = new Promise((resolvePromise) => {
      releaseAbout = () => {
        aboutSuspendControl.resolved = true
        resolvePromise()
      }
    })

    window.history.pushState({}, '', '/about')
    render(<App />)

    // Header must already be visible even while the lazy secondary route is suspended.
    await waitFor(() => {
      expect(screen.getByRole('link', { name: /Expense Splitter/i })).toBeInTheDocument()
    })
    expect(screen.queryByTestId('about-page-loaded')).not.toBeInTheDocument()

    await act(async () => {
      releaseAbout()
      await aboutSuspendControl.promise
    })

    expect(await screen.findByTestId('about-page-loaded')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Expense Splitter/i })).toBeInTheDocument()
  })

  it('redirects signed-out users from a protected secondary route to the eager Login route without AppHeader', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null })
    window.history.pushState({}, '', '/about')

    render(<App />)

    expect(await screen.findByTestId('login-page')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Expense Splitter/i })).not.toBeInTheDocument()
  })
})

describe('Brief 2 build, lint & route-splitting contracts', () => {
  it('configures package.json lint script with --deny-warnings', () => {
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'))
    expect(pkg.scripts?.lint).toBe('oxlint --deny-warnings')
  })

  it('lazy-loads all 12 secondary pages and keeps all 6 core pages eager in src/App.jsx', () => {
    const appSource = readFileSync(resolve(process.cwd(), 'src/App.jsx'), 'utf8')

    const lazyPages = [
      'Settings',
      'GroupSettings',
      'AccountStats',
      'GroupStats',
      'Guide',
      'About',
      'ScanSettings',
      'SettleUp',
      'RecordPayment',
      'History',
      'JoinGroup',
      'ClaimGuest',
    ]

    const eagerInApp = ['Login', 'ResetPassword', 'Groups', 'GroupSplit', 'BillView']

    expect(/<Suspense\b/.test(appSource)).toBe(true)

    for (const page of lazyPages) {
      const lazyPattern = new RegExp(`const\\s+${page}\\s*=\\s*(?:React\\.)?lazy\\(`)
      const staticImportPattern = new RegExp(`^import\\s+${page}\\s+from\\s+['"]\\.\\/pages\\/${page}(?:\\.jsx)?['"]`, 'm')
      expect(lazyPattern.test(appSource), `expected lazy() for ${page}`).toBe(true)
      expect(staticImportPattern.test(appSource), `expected no static import for ${page}`).toBe(false)
    }

    for (const page of eagerInApp) {
      const lazyPattern = new RegExp(`const\\s+${page}\\s*=\\s*(?:React\\.)?lazy\\(`)
      const staticImportPattern = new RegExp(`^import\\s+${page}\\s+from\\s+['"]\\.\\/pages\\/${page}(?:\\.jsx)?['"]`, 'm')
      expect(staticImportPattern.test(appSource), `expected eager static import for ${page}`).toBe(true)
      expect(lazyPattern.test(appSource), `expected no lazy() for ${page}`).toBe(false)
    }

    // GroupView is kept eager either directly in App.jsx or transitively via eager GroupSplit.jsx.
    const groupSplitSource = readFileSync(resolve(process.cwd(), 'src/pages/GroupSplit.jsx'), 'utf8')
    const groupViewLazy = /const\s+GroupView\s*=\s*(?:React\.)?lazy\(/
    const groupViewStaticInApp = /^import\s+GroupView\s+from\s+['"]\.\/pages\/GroupView(?:\.jsx)?['"]/m
    const groupViewStaticInSplit = /^import\s+GroupView\s+from\s+['"]\.\/GroupView(?:\.jsx)?['"]/m
    expect(groupViewLazy.test(appSource), 'expected no lazy() for GroupView in App.jsx').toBe(false)
    expect(groupViewLazy.test(groupSplitSource), 'expected no lazy() for GroupView in GroupSplit.jsx').toBe(false)
    expect(
      groupViewStaticInApp.test(appSource) || groupViewStaticInSplit.test(groupSplitSource),
      'expected GroupView to be eagerly imported in App.jsx or GroupSplit.jsx'
    ).toBe(true)
  })

  it('configures vendor chunk splitting for react/react-router and @supabase/supabase-js in vite.config.js', () => {
    const viteConfig = readFileSync(resolve(process.cwd(), 'vite.config.js'), 'utf8')
    expect(/vendor-react/.test(viteConfig)).toBe(true)
    expect(/vendor-supabase/.test(viteConfig)).toBe(true)
    expect(/react-router/.test(viteConfig)).toBe(true)
    expect(/@supabase/.test(viteConfig)).toBe(true)
  })
})
