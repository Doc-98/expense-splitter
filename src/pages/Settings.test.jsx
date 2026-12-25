import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import Settings from './Settings'
import { isSecretUnlocked } from '../lib/secretSettings'

vi.mock('../supabaseClient', () => {
  const chain = new Proxy(
    {},
    { get: (_t, prop) => (prop === 'then' ? (res) => Promise.resolve({ data: null, error: null }).then(res) : () => chain) }
  )
  return { supabase: { from: () => chain, rpc: () => chain, auth: { signOut: () => Promise.resolve({}) } } }
})
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-me' }, displayName: 'Marco', setDisplayName: vi.fn() }),
}))
vi.mock('../context/CurrencyContext', () => ({
  useCurrency: () => ({ code: 'EUR', setCurrency: vi.fn() }),
  CURRENCIES: [{ code: 'EUR', symbol: '€', name: 'Euro' }],
}))
// Section bodies are stubbed: this file only tests which section is active.
vi.mock('../components/BudgetsSection', () => ({ default: () => <div /> }))
vi.mock('../components/ScanSettingsSection', () => ({ default: () => <div /> }))
vi.mock('../components/GuideSection', () => ({ default: () => <div /> }))
vi.mock('../components/AboutSection', () => ({ default: () => <div /> }))
vi.mock('../components/SettingsGroupsSection', () => ({ default: () => <div /> }))
vi.mock('../components/SettingsLayoutSection', () => ({ default: () => <div /> }))
vi.mock('../components/SettingsNotificationsSection', () => ({ default: () => <div>notifications body</div> }))
vi.mock('../components/SettingsUpdatesSection', () => ({ default: () => <div /> }))

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname + loc.search}</div>
}

function renderAt(url, { entries } = {}) {
  return render(
    <MemoryRouter initialEntries={entries ?? [url]} initialIndex={entries ? entries.length - 1 : 0}>
      <Where />
      <Routes>
        <Route path="/" element={<div>Home page</div>} />
        <Route path="/other" element={<div>Other page</div>} />
        <Route path="/settings" element={<Settings />} />
      </Routes>
    </MemoryRouter>
  )
}

const heading = () => screen.getByRole('heading', { level: 1 })
const where = () => screen.getByTestId('where').textContent

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

describe('Settings ?section= sync', () => {
  it('opens the section named in ?section=', async () => {
    renderAt('/settings?section=budgets')
    expect(await screen.findByRole('heading', { level: 1, name: 'Budgets' })).toBeInTheDocument()
  })

  it('deep-links to the Notifications section via ?section=notifications', async () => {
    renderAt('/settings?section=notifications')
    expect(await screen.findByRole('heading', { level: 1, name: 'Notifications' })).toBeInTheDocument()
    expect(await screen.findByText('notifications body')).toBeInTheDocument()
  })

  it('shows the default (Profile) section with no ?section=', () => {
    renderAt('/settings')
    expect(heading()).toHaveTextContent('Profile')
  })

  it('shows the default section for an unknown ?section= value', () => {
    renderAt('/settings?section=nonsense')
    expect(heading()).toHaveTextContent('Profile')
  })

  it('selecting a section updates ?section= in the URL', async () => {
    const user = userEvent.setup({ delay: null })
    renderAt('/settings')
    await user.click(screen.getByRole('button', { name: 'Layout' }))
    expect(heading()).toHaveTextContent('Layout')
    expect(where()).toBe('/settings?section=layout')
  })

  it('preserves other query params when changing section', async () => {
    const user = userEvent.setup({ delay: null })
    renderAt('/settings?foo=bar&section=budgets')
    await user.click(screen.getByRole('button', { name: 'Layout' }))
    expect(where()).toContain('foo=bar')
    expect(where()).toContain('section=layout')
    expect(where()).not.toContain('section=budgets')
  })

  it('replaces the history entry instead of pushing a new one', async () => {
    const user = userEvent.setup({ delay: null })
    renderAt('/settings', { entries: ['/other', '/settings'] })
    await user.click(screen.getByRole('button', { name: 'Layout' }))
    await user.click(screen.getByRole('button', { name: 'Budgets' }))
    expect(where()).toBe('/settings?section=budgets')
    // Going back one entry must leave Settings entirely (to /other).
    window.history.replaceState({ idx: 5 }, '')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(where()).toBe('/other')
  })
})

describe('Settings back arrow', () => {
  it('goes to / when the page is the first history entry', async () => {
    const user = userEvent.setup({ delay: null })
    window.history.replaceState({ idx: 0 }, '')
    renderAt('/settings', { entries: ['/other', '/settings'] })
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(where()).toBe('/')
  })

  it('goes back one entry when there is history', async () => {
    const user = userEvent.setup({ delay: null })
    window.history.replaceState({ idx: 3 }, '')
    renderAt('/settings', { entries: ['/other', '/settings'] })
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(where()).toBe('/other')
    expect(screen.getByText('Other page')).toBeInTheDocument()
  })
})

describe('the secret section', () => {
  const JUST_FOUND_TEXT = 'You found the secret settings. They stay in the menu on this device.'
  const SECRET_KEY = 'spesa-secret-settings'
  const LOOK_KEY = 'spesa-launch-look'

  function tapAbout(times, gapMs = 100) {
    const aboutBtn = screen.getByRole('button', { name: 'About' })
    for (let i = 0; i < times; i++) {
      fireEvent.click(aboutBtn)
      if (i < times - 1 && gapMs > 0) vi.advanceTimersByTime(gapMs)
    }
  }

  function blockStorage() {
    const refuse = () => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(refuse)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('chooses the opening animation and plays it', async () => {
    vi.useRealTimers()
    localStorage.setItem(SECRET_KEY, 'on')
    const user = userEvent.setup({ delay: null })
    renderAt('/settings?section=secret')
    expect(screen.getByRole('button', { name: 'The split' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'The name' }))
    expect(screen.getByRole('button', { name: 'The name' })).toHaveAttribute('aria-pressed', 'true')
    expect(localStorage.getItem(LOOK_KEY)).toBe('name')
    await waitFor(() => expect(document.querySelector('.launch')).toBeNull())
  })

  it('hides "Secret" from the menu and falls back /settings?section=secret to Profile before unlock', () => {
    renderAt('/settings?section=secret')
    expect(screen.queryByRole('button', { name: 'Secret' })).not.toBeInTheDocument()
    expect(heading()).toHaveTextContent('Profile')
  })

  it('does not unlock after 6 taps on About', () => {
    renderAt('/settings')
    tapAbout(6, 200)
    expect(screen.queryByRole('button', { name: 'Secret' })).not.toBeInTheDocument()
    expect(heading()).toHaveTextContent('About')
    expect(isSecretUnlocked()).toBe(false)
  })

  it('unlocks on the 7th tap on About, inserts "Secret" after "About", opens it, and shows the message', () => {
    renderAt('/settings')
    tapAbout(7, 200)

    const aboutBtn = screen.getByRole('button', { name: 'About' })
    const secretBtn = screen.getByRole('button', { name: 'Secret' })
    expect(secretBtn).toBeInTheDocument()
    expect(aboutBtn.compareDocumentPosition(secretBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(heading()).toHaveTextContent('Secret')
    expect(where()).toBe('/settings?section=secret')
    expect(screen.getByText(JUST_FOUND_TEXT)).toBeInTheDocument()
    expect(localStorage.getItem(SECRET_KEY)).toBe('on')
  })

  it('counts taps exactly 1 second apart as in a row', () => {
    renderAt('/settings')
    tapAbout(7, 1000)
    expect(screen.getByRole('button', { name: 'Secret' })).toBeInTheDocument()
    expect(heading()).toHaveTextContent('Secret')
  })

  it('starts over after a pause longer than 1 second between taps', () => {
    renderAt('/settings')
    tapAbout(6, 200)
    vi.advanceTimersByTime(1001)
    fireEvent.click(screen.getByRole('button', { name: 'About' }))

    expect(screen.queryByRole('button', { name: 'Secret' })).not.toBeInTheDocument()
    expect(heading()).toHaveTextContent('About')

    // 6 more taps after that reset tap complete the new run of 7
    vi.advanceTimersByTime(200)
    tapAbout(6, 200)
    expect(screen.getByRole('button', { name: 'Secret' })).toBeInTheDocument()
    expect(heading()).toHaveTextContent('Secret')
  })

  it('starts over when another section is chosen between taps', () => {
    renderAt('/settings')
    tapAbout(4, 100)
    vi.advanceTimersByTime(100)
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }))
    vi.advanceTimersByTime(100)
    tapAbout(6, 100)

    expect(screen.queryByRole('button', { name: 'Secret' })).not.toBeInTheDocument()
    expect(heading()).toHaveTextContent('About')

    vi.advanceTimersByTime(100)
    fireEvent.click(screen.getByRole('button', { name: 'About' }))
    expect(screen.getByRole('button', { name: 'Secret' })).toBeInTheDocument()
    expect(heading()).toHaveTextContent('Secret')
  })

  it('clears the just-found message once another section is chosen', () => {
    renderAt('/settings')
    tapAbout(7, 100)
    expect(screen.getByText(JUST_FOUND_TEXT)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Layout' }))
    fireEvent.click(screen.getByRole('button', { name: 'Secret' }))
    expect(heading()).toHaveTextContent('Secret')
    expect(screen.queryByText(JUST_FOUND_TEXT)).not.toBeInTheDocument()
  })

  it('stays in the menu across reloads and allows /settings?section=secret once unlocked', () => {
    localStorage.setItem(SECRET_KEY, 'on')
    renderAt('/settings?section=secret')

    expect(screen.getByRole('button', { name: 'Secret' })).toBeInTheDocument()
    expect(heading()).toHaveTextContent('Secret')
    expect(screen.queryByText(JUST_FOUND_TEXT)).not.toBeInTheDocument()
  })

  it('does nothing special when tapping About 7 more times after already unlocked', () => {
    localStorage.setItem(SECRET_KEY, 'on')
    renderAt('/settings')

    tapAbout(7, 100)
    expect(screen.getAllByRole('button', { name: 'Secret' })).toHaveLength(1)
    expect(heading()).toHaveTextContent('About')
    expect(screen.queryByText(JUST_FOUND_TEXT)).not.toBeInTheDocument()
  })

  it('hiding removes the entry, opens About, keeps the chosen animation, and lets 7 taps bring it back', () => {
    renderAt('/settings')
    tapAbout(7, 100)
    fireEvent.click(screen.getByRole('button', { name: 'The name' }))
    expect(localStorage.getItem(LOOK_KEY)).toBe('name')

    fireEvent.click(screen.getByRole('button', { name: 'Hide secret settings' }))
    expect(screen.queryByRole('button', { name: 'Secret' })).not.toBeInTheDocument()
    expect(heading()).toHaveTextContent('About')
    expect(where()).toBe('/settings?section=about')
    expect(localStorage.getItem(SECRET_KEY)).toBeNull()
    expect(localStorage.getItem(LOOK_KEY)).toBe('name')

    // Bring it back with 7 taps — chosen look is preserved
    vi.advanceTimersByTime(1500)
    tapAbout(7, 100)
    expect(screen.getByRole('button', { name: 'Secret' })).toBeInTheDocument()
    expect(heading()).toHaveTextContent('Secret')
    expect(screen.getByText(JUST_FOUND_TEXT)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'The name' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('lasts until the page is left when storage is blocked', () => {
    blockStorage()
    const { unmount } = renderAt('/settings')
    tapAbout(7, 100)
    expect(heading()).toHaveTextContent('Secret')
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }))
    expect(screen.getByRole('button', { name: 'Secret' })).toBeInTheDocument()
    unmount()

    renderAt('/settings')
    expect(screen.queryByRole('button', { name: 'Secret' })).not.toBeInTheDocument()
  })
})
