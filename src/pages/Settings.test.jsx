import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom'
import Settings from './Settings'
import { isSecretUnlocked } from '../lib/secretSettings'
import { getSettingsLook, setSettingsLook, SETTINGS_LOOKS } from '../lib/settingsLook'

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
vi.mock('../context/ThemeContext', () => ({ useTheme: () => ({ mode: 'dark', theme: 'dark', setMode: vi.fn() }) }))
// Section bodies are stubbed: this file only tests which section is open.
vi.mock('../components/SettingsProfileSection', () => ({ default: () => <div>profile body</div> }))
vi.mock('../components/BudgetsSection', () => ({ default: () => <div>budgets body</div> }))
vi.mock('../components/ScanSettingsSection', () => ({ default: () => <div>scan body</div> }))
vi.mock('../components/GuideSection', () => ({ default: () => <div>guide body</div> }))
vi.mock('../components/SettingsGroupsSection', () => ({ default: () => <div>groups body</div> }))
vi.mock('../components/SettingsNotificationsSection', () => ({ default: () => <div>notifications body</div> }))
vi.mock('../components/SettingsUpdatesSection', () => ({ default: () => <div>updates body</div> }))
vi.mock('../components/SettingsLayoutSection', async () => {
  const { setSettingsLook } = await import('../lib/settingsLook')
  return {
    default: ({ onLookChange }) => (
      <div>
        layout body
        <button type="button" onClick={() => onLookChange(setSettingsLook('tiles'))}>
          to tiles
        </button>
      </div>
    ),
  }
})

function Where() {
  const loc = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <div data-testid="where">{loc.pathname + loc.search}</div>
      <button type="button" onClick={() => navigate(-1)}>
        phone back
      </button>
    </>
  )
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
const press = (name) => fireEvent.click(screen.getByRole('button', { name }))
// A row or a tile says its name and how it's set.
const open = (label) => press(new RegExp(`^${label}`))

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe.each(SETTINGS_LOOKS)('the %s look', (look) => {
  beforeEach(() => {
    setSettingsLook(look)
  })

  it.each([
    ['profile', 'profile body'],
    ['layout', 'layout body'],
    ['notifications', 'notifications body'],
    ['budgets', 'budgets body'],
    ['scan', 'scan body'],
    ['groups', 'groups body'],
    ['help', 'What’s new'],
    ['guide', 'guide body'],
    ['updates', 'updates body'],
    ['about', 'Spesa'],
  ])('opens ?section=%s', (id, body) => {
    renderAt(`/settings?section=${id}`)
    expect(screen.getAllByText(body).length).toBeGreaterThan(0)
  })

  it('opens a section, puts it in the address and keeps what else is there', () => {
    renderAt('/settings?foo=bar')
    open('Budgets')
    expect(screen.getByText('budgets body')).toBeInTheDocument()
    expect(where()).toBe('/settings?foo=bar&section=budgets')
  })

  it('goes from Help to one of its pages and back with the phone', () => {
    renderAt('/settings')
    open('Help and updates')
    open('What’s new')
    expect(screen.getByText('updates body')).toBeInTheDocument()
    press('phone back')
    expect(where()).toBe('/settings?section=help')
    expect(screen.queryByText('updates body')).not.toBeInTheDocument()
  })

  it('asks before signing out', async () => {
    renderAt('/settings')
    press('Sign out')
    const sheet = await screen.findByRole('dialog', { name: 'Sign out of Spesa?' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('goes back to where the page was opened from', () => {
    window.history.replaceState({ idx: 3 }, '')
    renderAt('/settings', { entries: ['/other', '/settings'] })
    press('Back')
    expect(where()).toBe('/other')
  })

  it('goes to the groups when the page is the first in the history', () => {
    window.history.replaceState({ idx: 0 }, '')
    renderAt('/settings', { entries: ['/other', '/settings'] })
    press('Back')
    expect(where()).toBe('/')
  })
})

describe('the overview', () => {
  it('is what there is without a choice, and says how things are set', async () => {
    expect(getSettingsLook()).toBe('list')
    renderAt('/settings')
    expect(heading()).toHaveTextContent('Settings')
    expect(screen.getByRole('button', { name: /^Marco/ })).toHaveTextContent('EUR for new groups')
    expect(screen.getByRole('button', { name: /^Layout/ })).toHaveTextContent('Dark theme')
    expect(screen.getByRole('button', { name: /^Receipt scan/ })).toHaveTextContent('Read by this device')
    expect(await screen.findByText('None yet')).toBeInTheDocument()
  })

  it('shows itself for a section there isn’t', () => {
    renderAt('/settings?section=nonsense')
    expect(heading()).toHaveTextContent('Settings')
  })

  it('gives each section a step in the history: the phone goes back to the overview, then out', () => {
    renderAt('/settings', { entries: ['/other', '/settings'] })
    open('Layout')
    expect(heading()).toHaveTextContent('Layout')
    press('phone back')
    expect(heading()).toHaveTextContent('Settings')
    press('phone back')
    expect(where()).toBe('/other')
  })

  it('takes that same step back with the arrow, and puts the focus where it was', () => {
    renderAt('/settings', { entries: ['/other', '/settings'] })
    const row = screen.getByRole('button', { name: /^Layout/ })
    row.focus()
    fireEvent.click(row)
    expect(heading()).toHaveFocus()
    press('Back')
    expect(screen.getByRole('button', { name: /^Layout/ })).toHaveFocus()
    press('phone back')
    expect(where()).toBe('/other')
  })

  it('leaves, with the arrow, a section a link opened', () => {
    window.history.replaceState({ idx: 3 }, '')
    renderAt('/settings', { entries: ['/other', '/settings?section=budgets'] })
    press('Back')
    expect(where()).toBe('/other')
  })

  it('goes up to Help from a page of it a link opened', () => {
    renderAt('/settings?section=guide')
    press('Back')
    expect(heading()).toHaveTextContent('Help and updates')
  })
})

describe('the strip', () => {
  beforeEach(() => {
    setSettingsLook('strip')
  })
  const tab = (name) => within(screen.getByRole('navigation')).getByRole('button', { name })

  it('starts on Profile, with only its name marked', () => {
    renderAt('/settings')
    expect(tab('Profile')).toHaveAttribute('aria-current', 'page')
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(1)
    expect(screen.getByText('profile body')).toBeInTheDocument()
  })

  it('takes one step in the history, however many sections were looked at', () => {
    renderAt('/settings', { entries: ['/other', '/settings'] })
    fireEvent.click(tab('Layout'))
    fireEvent.click(tab('Budgets'))
    press('phone back')
    expect(where()).toBe('/other')
  })

  it('marks Help for the pages in it', () => {
    renderAt('/settings?section=guide')
    expect(tab('Help and updates')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { level: 2, name: 'How to use Spesa' })).toBeInTheDocument()
  })

  function swipe(from, to, element = screen.getByText(/ body$/)) {
    fireEvent.touchStart(element, { touches: [{ clientX: from[0], clientY: from[1] }] })
    fireEvent.touchEnd(element, { changedTouches: [{ clientX: to[0], clientY: to[1] }] })
  }

  it('goes to the next or the one before with a swipe', () => {
    renderAt('/settings?section=budgets')
    swipe([300, 200], [180, 210])
    expect(screen.getByText('scan body')).toBeInTheDocument()
    swipe([180, 200], [300, 210])
    expect(screen.getByText('budgets body')).toBeInTheDocument()
  })

  it('stays for a short swipe, a slanted one, one from the edge, and before the first', () => {
    renderAt('/settings')
    swipe([300, 200], [250, 200])
    swipe([300, 200], [200, 300])
    swipe([10, 200], [200, 200])
    swipe([180, 200], [300, 200])
    expect(screen.getByText('profile body')).toBeInTheDocument()
  })
})

describe('the tiles', () => {
  beforeEach(() => {
    setSettingsLook('tiles')
  })

  it('opens a section in a drawer over them, which the phone closes', async () => {
    renderAt('/settings', { entries: ['/other', '/settings'] })
    open('Budgets')
    const drawer = screen.getByRole('dialog', { name: 'Budgets' })
    expect(within(drawer).getByText('budgets body')).toBeInTheDocument()
    expect(heading()).toHaveTextContent('Settings')
    press('phone back')
    expect(where()).toBe('/settings')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('closes with Escape, one step back', async () => {
    renderAt('/settings', { entries: ['/other', '/settings'] })
    open('Budgets')
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    await waitFor(() => expect(where()).toBe('/settings'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    press('phone back')
    expect(where()).toBe('/other')
  })
})

it('changes look at once, with the same section open, and remembers it', async () => {
  const user = userEvent.setup({ delay: null })
  renderAt('/settings')
  open('Layout')
  await user.click(screen.getByRole('button', { name: 'to tiles' }))
  expect(within(screen.getByRole('dialog', { name: 'Layout' })).getByText(/layout body/)).toBeInTheDocument()
  expect(getSettingsLook()).toBe('tiles')
})

it('has the page to go back to after changing look from the strip', async () => {
  const user = userEvent.setup({ delay: null })
  setSettingsLook('strip')
  renderAt('/settings', { entries: ['/other', '/settings?section=layout'] })
  await user.click(screen.getByRole('button', { name: 'to tiles' }))
  expect(screen.getByRole('dialog', { name: 'Layout' })).toBeInTheDocument()
  press('phone back')
  expect(where()).toBe('/settings')
  press('phone back')
  expect(where()).toBe('/other')
})

describe('the secret section', () => {
  const JUST_FOUND_TEXT = 'You found the secret settings. They stay under Help and updates on this device.'
  const SECRET_KEY = 'spesa-secret-settings'
  const LOOK_KEY = 'spesa-launch-look'

  function tapName(times, gapMs = 100) {
    for (let i = 0; i < times; i++) {
      fireEvent.click(document.querySelector('.set-mark'))
      if (i < times - 1) vi.advanceTimersByTime(gapMs)
    }
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('isn’t there before it’s found', () => {
    renderAt('/settings?section=secret')
    expect(heading()).toHaveTextContent('Settings')
    open('Help and updates')
    expect(screen.queryByRole('button', { name: /^Secret/ })).not.toBeInTheDocument()
  })

  it.each(SETTINGS_LOOKS)('opens on the 7th tap on the name in About (%s)', (look) => {
    setSettingsLook(look)
    renderAt('/settings?section=about')
    tapName(6, 200)
    expect(isSecretUnlocked()).toBe(false)
    vi.advanceTimersByTime(200)
    tapName(1)
    act(() => vi.advanceTimersByTime(10))
    expect(where()).toBe('/settings?section=secret')
    expect(screen.getByText(JUST_FOUND_TEXT)).toBeInTheDocument()
    expect(localStorage.getItem(SECRET_KEY)).toBe('on')
  })

  it('counts taps a second apart as in a row, and starts over after a longer pause', () => {
    renderAt('/settings?section=about')
    tapName(6, 1000)
    vi.advanceTimersByTime(1001)
    tapName(6, 1000)
    expect(isSecretUnlocked()).toBe(false)
    vi.advanceTimersByTime(1000)
    tapName(1)
    expect(isSecretUnlocked()).toBe(true)
  })

  it('is under Help from then on, without saying again that it was found', () => {
    renderAt('/settings?section=about')
    tapName(7)
    press('Back')
    expect(heading()).toHaveTextContent('Help and updates')
    open('Secret')
    expect(heading()).toHaveTextContent('Secret')
    expect(screen.queryByText(JUST_FOUND_TEXT)).not.toBeInTheDocument()
  })

  it('stays across reloads, and more taps on the name do nothing', () => {
    localStorage.setItem(SECRET_KEY, 'on')
    renderAt('/settings?section=about')
    tapName(7)
    expect(heading()).toHaveTextContent('About')
  })

  it('goes away when hidden, keeps what was chosen, and can be found again', () => {
    renderAt('/settings?section=about')
    tapName(7)
    press('The name')
    expect(localStorage.getItem(LOOK_KEY)).toBe('name')
    press('Hide secret settings')
    expect(where()).toBe('/settings?section=about')
    expect(localStorage.getItem(SECRET_KEY)).toBeNull()
    expect(localStorage.getItem(LOOK_KEY)).toBe('name')
    vi.advanceTimersByTime(1500)
    tapName(7)
    expect(heading()).toHaveTextContent('Secret')
    expect(screen.getByRole('button', { name: 'The name' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('lasts until the page is left when storage is blocked', () => {
    const refuse = () => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    }
    for (const method of ['getItem', 'setItem', 'removeItem']) vi.spyOn(Storage.prototype, method).mockImplementation(refuse)
    const { unmount } = renderAt('/settings?section=about')
    tapName(7)
    expect(heading()).toHaveTextContent('Secret')
    press('Back')
    expect(screen.getByRole('button', { name: /^Secret/ })).toBeInTheDocument()
    unmount()
    renderAt('/settings?section=help')
    expect(screen.queryByRole('button', { name: /^Secret/ })).not.toBeInTheDocument()
  })
})
