import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import Settings from './Settings'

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
  const about = () => screen.getByRole('button', { name: 'About' })
  const secret = () => screen.queryByRole('button', { name: 'Secret' })
  async function tapAbout(user, times) {
    for (let i = 0; i < times; i++) await user.click(about())
  }
  beforeEach(() => localStorage.clear())

  it('opens after seven taps on About, and stays in the menu', async () => {
    const user = userEvent.setup({ delay: null })
    const { unmount } = renderAt('/settings')
    await tapAbout(user, 6)
    expect(heading()).toHaveTextContent('About')
    expect(secret()).not.toBeInTheDocument()
    await tapAbout(user, 1)
    expect(heading()).toHaveTextContent('Secret')
    expect(where()).toBe('/settings?section=secret')
    expect(screen.getByText(/You found the secret settings/)).toBeInTheDocument()
    unmount()

    renderAt('/settings?section=secret')
    expect(heading()).toHaveTextContent('Secret')
    expect(screen.queryByText(/You found the secret settings/)).not.toBeInTheDocument()
  })

  it("can't be opened by its link before it's found", () => {
    renderAt('/settings?section=secret')
    expect(heading()).toHaveTextContent('Profile')
    expect(secret()).not.toBeInTheDocument()
  })

  it('chooses the opening animation and plays it', async () => {
    localStorage.setItem('spesa-secret-settings', 'on')
    const user = userEvent.setup({ delay: null })
    renderAt('/settings?section=secret')
    expect(screen.getByRole('button', { name: 'The split' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'The name' }))
    expect(screen.getByRole('button', { name: 'The name' })).toHaveAttribute('aria-pressed', 'true')
    expect(localStorage.getItem('spesa-launch-look')).toBe('name')
    await waitFor(() => expect(document.querySelector('.launch')).toBeNull())
  })

  it('can be hidden again', async () => {
    localStorage.setItem('spesa-secret-settings', 'on')
    const user = userEvent.setup({ delay: null })
    renderAt('/settings?section=secret')
    await user.click(screen.getByRole('button', { name: 'Hide secret settings' }))
    expect(heading()).toHaveTextContent('About')
    expect(secret()).not.toBeInTheDocument()
  })
})
