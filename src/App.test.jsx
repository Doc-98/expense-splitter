import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { holdLaunch, MAX_PAGE_WAIT_MS } from './lib/launchGate'

// The sign-in round trip for an invite link opened while signed out: the
// real App routing, AuthContext, RequireAuth and Login — with the pages at
// either end (and the chrome around them) stubbed out.
const { auth } = vi.hoisted(() => ({
  auth: { listener: null, session: null, signUp: null },
}))
vi.mock('./supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: await auth.session }, error: null }),
      signUp: (...args) => auth.signUp(...args),
      onAuthStateChange: (cb) => {
        auth.listener = cb
        return { data: { subscription: { unsubscribe: () => {} } } }
      },
    },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }) }),
  },
}))
vi.mock('./components/PwaUpdater', () => ({ default: () => null }))
vi.mock('./components/InstallPrompt', () => ({ default: () => null }))
vi.mock('./components/AppHeader', () => ({ default: () => null }))
vi.mock('./pages/JoinGroup', () => ({ default: () => <p>Join page</p> }))
vi.mock('./pages/ClaimGuest', () => ({ default: () => <p>Claim page</p> }))
vi.mock('./pages/PickByLink', () => ({ default: () => <p>Pick by link page</p> }))
vi.mock('./pages/PickItems', () => ({ default: () => <p>Pick items page</p> }))
vi.mock('./pages/Groups', () => ({ default: () => <p>Groups page</p> }))
// Pulls in the PWA plugin's virtual module, which only exists in a real build.
vi.mock('./pages/Settings', () => ({ default: () => null }))

const SESSION = { user: { id: 'user-1', email: 'friend@example.com' } }

async function openAt(path) {
  window.history.pushState({}, '', path)
  render(<App />)
  await screen.findByText(/Split receipts with your people|page$/)
}

async function signIn() {
  await act(async () => auth.listener('SIGNED_IN', SESSION))
}

beforeEach(() => {
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  auth.session = null
  auth.listener = null
  auth.signUp = vi.fn(async () => ({ data: { session: null }, error: null }))
})

afterEach(() => localStorage.clear())

describe('opening an invite link while signed out', () => {
  it('asks them to sign in, saying why, then goes straight to the invite', async () => {
    await openAt('/join/abc123')
    expect(window.location.pathname).toBe('/login')
    expect(screen.getByText(/You've been invited to a group/)).toBeInTheDocument()

    await signIn()
    expect(await screen.findByText('Join page')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/join/abc123')
  })

  it('works for a guest-claim link too', async () => {
    await openAt('/claim/tok-1')
    expect(screen.getByText(/kept your place in a group/)).toBeInTheDocument()
    await signIn()
    expect(await screen.findByText('Claim page')).toBeInTheDocument()
  })

  it('still remembers the invite when the sign-in happens in another tab (email confirmation)', async () => {
    await openAt('/join/abc123')
    // The confirmation link opens a fresh tab at the site root, with its
    // own empty sessionStorage.
    sessionStorage.clear()
    window.history.pushState({}, '', '/')
    auth.session = SESSION
    render(<App />)
    expect(await screen.findAllByText('Join page')).not.toHaveLength(0)
    expect(window.location.pathname).toBe('/join/abc123')
  })
})

describe('picking your own items while signed out', () => {
  it('opens a scanned link as it is, without asking to sign in', async () => {
    await openAt('/pick/00000000-0000-4000-8000-00000000000a')
    expect(screen.getByText('Pick by link page')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/pick/00000000-0000-4000-8000-00000000000a')
  })

  it('still asks for it on the group’s own page', async () => {
    await openAt('/groups/g1/bills/b1/pick')
    expect(window.location.pathname).toBe('/login')
    expect(screen.queryByText('Pick items page')).toBeNull()
  })
})

describe('confirming a new account from a different browser', () => {
  it("sends the confirmation email back to the invite, not the site's front page", async () => {
    const user = userEvent.setup({ delay: null })
    await openAt('/join/abc123')
    await user.click(screen.getByRole('button', { name: 'Create an account' }))
    await user.type(screen.getByLabelText('Your name'), 'Alex')
    await user.type(screen.getByLabelText('Email'), 'friend@example.com')
    await user.type(screen.getByLabelText('Password'), 'secret1')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(auth.signUp).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ emailRedirectTo: `${window.location.origin}/join/abc123` }),
      })
    )
    expect(await screen.findByText(/Open it, and you go straight to your invite/)).toBeInTheDocument()
  })

  it('lands on the invite with nothing saved in that browser', async () => {
    // A mail app's built-in browser: no saved invite, but the link itself
    // points at it, and opening it signs the person in.
    auth.session = SESSION
    window.history.pushState({}, '', '/join/abc123')
    render(<App />)
    expect(await screen.findByText('Join page')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/join/abc123')
  })
})

describe('signing in with nothing pending', () => {
  it('goes to the groups list, with no invite note on the sign-in screen', async () => {
    await openAt('/login')
    expect(screen.queryByText(/You've been invited|kept your place/)).not.toBeInTheDocument()
    await signIn()
    expect(await screen.findByText('Groups page')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
  })
})

describe('PUSH_NAVIGATE service worker messages', () => {
  it('navigates on a safe relative URL and falls back to / on disguised open redirects', async () => {
    const listeners = []
    const originalSw = Object.getOwnPropertyDescriptor(window.navigator, 'serviceWorker')
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: {
        addEventListener: (type, fn) => {
          if (type === 'message') listeners.push(fn)
        },
        removeEventListener: (type, fn) => {
          const idx = listeners.indexOf(fn)
          if (idx >= 0) listeners.splice(idx, 1)
        },
      },
    })
    try {
      auth.session = SESSION
      window.history.pushState({}, '', '/')
      render(<App />)
      await screen.findByText('Groups page')
      expect(listeners).toHaveLength(1)

      await act(async () => {
        listeners[0]({ data: { type: 'PUSH_NAVIGATE', url: '/join/push-test' } })
      })
      expect(await screen.findByText('Join page')).toBeInTheDocument()
      expect(window.location.pathname).toBe('/join/push-test')

      await act(async () => {
        listeners[0]({ data: { type: 'PUSH_NAVIGATE', url: '/\\evil.example' } })
      })
      expect(await screen.findByText('Groups page')).toBeInTheDocument()
      expect(window.location.pathname).toBe('/')
    } finally {
      if (originalSw) Object.defineProperty(window.navigator, 'serviceWorker', originalSw)
      else delete window.navigator.serviceWorker
    }
  })
})

describe('the opening animation', () => {
  const cover = () => document.querySelector('.launch')
  const advance = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))

  it("waits for as long as it takes to know who's signed in, then at most 2.5s for the page", async () => {
    vi.useFakeTimers()
    const release = holdLaunch() // A page that never finishes loading.
    try {
      let known
      auth.session = new Promise((resolve) => (known = resolve))
      window.history.pushState({}, '', '/')
      render(<App />)
      await advance(10_000)
      expect(cover()).not.toBeNull()

      known(SESSION)
      // Signing in also reads what's saved offline, which takes a moment.
      for (let i = 0; i < 50 && !screen.queryByText('Groups page'); i++) await advance(10)
      expect(screen.getByText('Groups page')).toBeInTheDocument()
      await advance(MAX_PAGE_WAIT_MS - 200)
      expect(cover()).not.toBeNull()
      await advance(400)
      expect(cover()).toBeNull()
    } finally {
      release()
      vi.useRealTimers()
    }
  })
})
