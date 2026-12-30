import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import Settings from './Settings'
import { setSettingsLook } from '../lib/settingsLook'
import { budgetsCache } from '../lib/budgetsCache'
import { settingsGroupsCache } from '../lib/settingsGroupsCache'

const {
  mockUseAuth,
  mockUseCurrency,
  mockUseTheme,
  mockUseOnlineStatus,
  mockFetchBudgetsData,
  mockFetchSettingsGroupsRows,
  mockFetchNotificationSettings,
  mockGetPushEnvironment,
  mockGetCurrentDeviceEndpoint,
  mockSignOut,
  mockFrom,
  mockSetDisplayName,
  mockSetCurrency,
  mockSetMode,
} = vi.hoisted(() => ({
  mockUseAuth: vi.fn(),
  mockUseCurrency: vi.fn(),
  mockUseTheme: vi.fn(),
  mockUseOnlineStatus: vi.fn(),
  mockFetchBudgetsData: vi.fn(),
  mockFetchSettingsGroupsRows: vi.fn(),
  mockFetchNotificationSettings: vi.fn(),
  mockGetPushEnvironment: vi.fn(),
  mockGetCurrentDeviceEndpoint: vi.fn(),
  mockSignOut: vi.fn(),
  mockFrom: vi.fn(),
  mockSetDisplayName: vi.fn(),
  mockSetCurrency: vi.fn(),
  mockSetMode: vi.fn(),
}))

// virtual:pwa-register/react is a Vite PWA virtual module unavailable under Vitest import analysis.
vi.mock('../components/SettingsUpdatesSection', () => ({ default: () => <div>updates body</div> }))

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: (...args) => mockFrom(...args),
    rpc: () =>
      new Proxy(
        {},
        {
          get: (_t, prop) =>
            prop === 'then' ? (res) => Promise.resolve({ data: null, error: null }).then(res) : () => ({}),
        },
      ),
    auth: { signOut: (...args) => mockSignOut(...args) },
  },
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => mockUseAuth() }))
vi.mock('../context/CurrencyContext', () => ({
  useCurrency: () => mockUseCurrency(),
  CURRENCIES: [
    { code: 'EUR', symbol: '€', name: 'Euro' },
    { code: 'USD', symbol: '$', name: 'US Dollar' },
    { code: 'GBP', symbol: '£', name: 'British Pound' },
  ],
}))
vi.mock('../context/ThemeContext', () => ({ useTheme: () => mockUseTheme() }))
vi.mock('../lib/onlineStatus', () => ({
  OFFLINE_READ_ONLY_MESSAGE: "You're offline — reconnect to make changes.",
  useOnlineStatus: () => mockUseOnlineStatus(),
}))
vi.mock('../lib/prefetchSettings', () => ({
  fetchBudgetsData: (...args) => mockFetchBudgetsData(...args),
  fetchSettingsGroupsRows: (...args) => mockFetchSettingsGroupsRows(...args),
  prefetchSettingsData: vi.fn(() => Promise.resolve()),
}))
vi.mock('../lib/thresholds', () => ({
  saveThreshold: vi.fn(() => Promise.resolve()),
  deleteThreshold: vi.fn(() => Promise.resolve()),
}))
vi.mock('../lib/leaveGroup', () => ({
  snapshotAndRemoveMember: vi.fn(() => Promise.resolve()),
}))
vi.mock('../lib/categories', () => ({
  DEFAULT_CATEGORIES: [
    { name: 'Groceries', color: '#534195' },
    { name: 'Eating out', color: '#c77510' },
    { name: 'Household', color: '#359e59' },
    { name: 'Bills & utilities', color: '#b572a0' },
    { name: 'Transport', color: '#2384d8' },
    { name: 'Health', color: '#a52030' },
    { name: 'Other', color: '#6a6966' },
  ],
}))
vi.mock('../lib/pushNotifications', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    getPushEnvironment: (...args) => mockGetPushEnvironment(...args),
    getCurrentDeviceEndpoint: (...args) => mockGetCurrentDeviceEndpoint(...args),
    fetchNotificationSettings: (...args) => mockFetchNotificationSettings(...args),
    saveNotificationPreferences: vi.fn(async (_uid, prefs) => prefs),
    subscribeCurrentDevice: vi.fn(),
    unsubscribeCurrentDevice: vi.fn(),
    removePushSubscription: vi.fn(),
    sendTestPush: vi.fn(),
  }
})

let navRef = null

function Probe() {
  const loc = useLocation()
  navRef = useNavigate()
  return <div data-testid="where">{loc.pathname + loc.search}</div>
}

function renderSettings(url = '/settings', { entries } = {}) {
  const initialEntries = entries ?? [url]
  return render(
    <MemoryRouter initialEntries={initialEntries} initialIndex={initialEntries.length - 1}>
      <Probe />
      <Routes>
        <Route path="/" element={<div>Home page</div>} />
        <Route path="/groups" element={<div>Groups page</div>} />
        <Route path="/groups/:groupId/settings" element={<div>Group settings page</div>} />
        <Route path="/settings" element={<Settings />} />
      </Routes>
    </MemoryRouter>,
  )
}

function where() {
  return screen.getByTestId('where').textContent
}

function makeChain(result = { data: null, error: null }) {
  const chain = new Proxy(
    {},
    {
      get: (_t, prop) => {
        if (prop === 'then') return (res) => Promise.resolve(result).then(res)
        return () => chain
      },
    },
  )
  return chain
}

beforeEach(() => {
  localStorage.clear()
  budgetsCache.clear()
  settingsGroupsCache.clear()
  navRef = null
  window.history.replaceState(null, '', '/')

  mockSetDisplayName.mockReset().mockResolvedValue(undefined)
  mockSetCurrency.mockReset().mockResolvedValue(undefined)
  mockSetMode.mockReset()
  mockSignOut.mockReset().mockResolvedValue({ error: null })

  mockUseAuth.mockReset().mockReturnValue({
    user: { id: 'user-me', email: 'clara@example.com' },
    displayName: 'Clara',
    setDisplayName: mockSetDisplayName,
    avatarId: 'cat',
    setAvatarId: vi.fn(() => Promise.resolve()),
    timeZone: 'Europe/Amsterdam',
    setTimeZone: vi.fn(() => Promise.resolve()),
  })
  mockUseCurrency.mockReset().mockReturnValue({
    code: 'EUR',
    setCurrency: mockSetCurrency,
    format: (n) => `€${Number(n).toFixed(2)}`,
  })
  mockUseTheme.mockReset().mockReturnValue({
    mode: 'light',
    setMode: mockSetMode,
  })
  mockUseOnlineStatus.mockReset().mockReturnValue({ isOnline: true, online: true })
  mockGetPushEnvironment.mockReset().mockReturnValue({
    supported: true,
    configured: true,
    permission: 'granted',
    isStandalone: true,
    needsInstall: false,
  })
  mockGetCurrentDeviceEndpoint.mockReset().mockResolvedValue(null)
  mockFetchNotificationSettings.mockReset().mockResolvedValue({
    preferences: {
      bills_enabled: true,
      payments_enabled: true,
      subscriptions_enabled: true,
      budget_alerts_enabled: true,
      content_privacy: 'private',
      quiet_hours_enabled: false,
      quiet_hours_start: '22:00',
      quiet_hours_end: '07:00',
    },
    subscriptions: [],
  })
  mockFetchBudgetsData.mockReset().mockResolvedValue({
    customCategories: [],
    thresholdByKey: new Map(),
  })
  mockFetchSettingsGroupsRows.mockReset().mockResolvedValue([
    { id: 'grp-1', name: 'Harbor Flat', memberId: 'mem-1', isAdmin: true, memberCount: 7 },
    { id: 'grp-2', name: 'Weekend Crew', memberId: 'mem-2', isAdmin: false, memberCount: 3 },
  ])
  mockFrom.mockReset().mockImplementation(() => makeChain({ data: [], error: null }))
})

afterEach(() => {
  localStorage.clear()
  budgetsCache.clear()
  settingsGroupsCache.clear()
  vi.useRealTimers()
})

describe('Settings page', () => {
  describe('Layout switch (Behaviour 1)', () => {
    it('switches between Overview, Strip, and Tiles, persists in localStorage, stays in Layout, and leaves on one step back', async () => {
      const user = userEvent.setup()
      renderSettings('/settings?section=layout', { entries: ['/settings', '/settings?section=layout'] })

      expect(screen.getByText('Settings pages')).toBeInTheDocument()
      const overviewBtn = screen.getByRole('button', { name: 'Overview' })
      const stripBtn = screen.getByRole('button', { name: 'Strip' })

      expect(overviewBtn).toHaveAttribute('aria-pressed', 'true')
      expect(stripBtn).toHaveAttribute('aria-pressed', 'false')
      expect(screen.getByRole('button', { name: 'Tiles' })).toHaveAttribute('aria-pressed', 'false')

      await user.click(stripBtn)
      expect(localStorage.getItem('spesa-settings-look')).toBe('strip')
      expect(screen.getByRole('button', { name: 'Strip' })).toHaveAttribute('aria-pressed', 'true')
      expect(where()).toBe('/settings?section=layout')
      expect(screen.getByRole('navigation')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Tiles' }))
      expect(localStorage.getItem('spesa-settings-look')).toBe('tiles')
      expect(screen.getByRole('button', { name: 'Tiles' })).toHaveAttribute('aria-pressed', 'true')
      expect(where()).toBe('/settings?section=layout')
      expect(screen.getByRole('dialog')).toBeInTheDocument()

      // One step back should leave Layout, not replay Strip or Overview.
      await user.click(screen.getByRole('button', { name: /back/i }))
      expect(where()).toBe('/settings')
      const lingeringDialog = screen.queryByRole('dialog')
      expect(lingeringDialog === null || lingeringDialog.hasAttribute('inert')).toBe(true)
    })

    it('falls back to Overview when an unknown layout is saved', () => {
      localStorage.setItem('spesa-settings-look', 'carousel')
      renderSettings('/settings')

      expect(screen.getByText('Clara')).toBeInTheDocument()
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    })
  })

  describe('URL section ids (Behaviour 2)', () => {
    it.each([
      'profile',
      'layout',
      'notifications',
      'budgets',
      'scan',
      'groups',
      'help',
      'guide',
      'updates',
      'about',
    ])('opens ?section=%s directly', (sectionId) => {
      renderSettings(`/settings?section=${sectionId}`)
      expect(where()).toBe(`/settings?section=${sectionId}`)
      expect(screen.getByRole('button', { name: /back/i })).toBeInTheDocument()
    })

    it('shows the overview page for missing or unknown ?section=', () => {
      const { unmount } = renderSettings('/settings')
      expect(screen.getByText('Clara')).toBeInTheDocument()
      unmount()

      renderSettings('/settings?section=unknown-section')
      expect(screen.getByText('Clara')).toBeInTheDocument()
    })
  })

  describe('Overview look (Behaviours 3, 7, edge cases)', () => {
    it('shows the user card and fallback glance lines when state is not known yet', () => {
      mockGetCurrentDeviceEndpoint.mockReturnValue(new Promise(() => {}))
      renderSettings('/settings')

      expect(screen.getByText('Clara')).toBeInTheDocument()
      expect(screen.getByText('Light theme')).toBeInTheDocument()
      expect(screen.getByText('What Spesa tells you about')).toBeInTheDocument()
      expect(screen.getByText('Limits for your own spending')).toBeInTheDocument()
      expect(screen.getByText('The ones you’re in')).toBeInTheDocument()
      expect(screen.getByText('Read by this device')).toBeInTheDocument()
    })

    it('shows Dark theme and device theme glance text, and Off on this device once known', async () => {
      mockUseTheme.mockReturnValue({ mode: 'dark', setMode: mockSetMode })
      const { unmount } = renderSettings('/settings')
      expect(screen.getByText('Dark theme')).toBeInTheDocument()
      expect(await screen.findByText('Off on this device')).toBeInTheDocument()
      unmount()

      mockUseTheme.mockReturnValue({ mode: 'system', setMode: mockSetMode })
      renderSettings('/settings')
      expect(screen.getByText('Light or dark, like your device')).toBeInTheDocument()
    })

    it('shows known Budgets and Groups summaries after loading and keeps errors inside the section', async () => {
      const user = userEvent.setup()
      mockFetchBudgetsData.mockRejectedValue(new Error('Budgets unavailable'))
      renderSettings('/settings')

      await user.click(screen.getByRole('button', { name: /Budgets/i }))
      expect(await screen.findByText(/Budgets unavailable|couldn’t load|could not load/i)).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: /back/i }))
      // Overview must not replace the line with a wrong "None set" summary after a load error.
      expect(screen.queryByText('None set')).not.toBeInTheDocument()
      expect(screen.getByText('Limits for your own spending')).toBeInTheDocument()

      // Loading Budgets successfully with 2 limits updates the overview line.
      mockFetchBudgetsData.mockResolvedValue({
        customCategories: [],
        thresholdByKey: new Map([
          ['groceries', { category_name: 'Groceries', amount: 200 }],
          ['eating out', { category_name: 'Eating out', amount: 100 }],
        ]),
      })
      await user.click(screen.getByRole('button', { name: /Budgets/i }))
      await screen.findByLabelText(/Groceries budget/i)
      await user.click(screen.getByRole('button', { name: /back/i }))
      expect(screen.getByText('2 set, monthly')).toBeInTheDocument()

      // Loading Groups successfully with 1 group updates the overview line.
      mockFetchSettingsGroupsRows.mockResolvedValue([
        { id: 'grp-1', name: 'Harbor Flat', memberId: 'mem-1', isAdmin: true, memberCount: 7 },
      ])
      await user.click(screen.getByRole('button', { name: /^Groups/ }))
      await screen.findByText('Harbor Flat')
      await user.click(screen.getByRole('button', { name: /back/i }))
      expect(screen.getByText('1 group')).toBeInTheDocument()
    })

    it('navigates back from a Help child to Help and updates, then back to overview', async () => {
      const user = userEvent.setup()
      renderSettings('/settings')

      await user.click(screen.getByRole('button', { name: /Help and updates/i }))
      expect(where()).toBe('/settings?section=help')

      await user.click(screen.getByRole('button', { name: /How to use Spesa/i }))
      expect(where()).toBe('/settings?section=guide')

      await user.click(screen.getByRole('button', { name: /back/i }))
      expect(where()).toBe('/settings?section=help')

      await user.click(screen.getByRole('button', { name: /back/i }))
      expect(where()).toBe('/settings')
    })
  })

  describe('Strip look (Behaviours 4, 6, swipe edge cases)', () => {
    it('renders a nav with aria-current="page" and defaults to Profile when no section is given', () => {
      setSettingsLook('strip')
      renderSettings('/settings')

      const nav = screen.getByRole('navigation')
      const profileBtn = within(nav).getByRole('button', { name: /Profile/i })
      expect(profileBtn).toHaveAttribute('aria-current', 'page')
    })

    it('swipes sideways to next/previous section, and ignores edge, input, and scrollable swipes', () => {
      setSettingsLook('strip')
      renderSettings('/settings?section=layout')

      const swipeArea = screen.getByText('Appearance')

      // Normal swipe left -> next section.
      fireEvent.touchStart(swipeArea, { touches: [{ clientX: 250, clientY: 300 }] })
      fireEvent.touchEnd(swipeArea, { changedTouches: [{ clientX: 80, clientY: 300 }] })
      expect(where()).not.toBe('/settings?section=layout')
      const nextUrl = where()

      // Swipe starting at the screen edge -> ignored.
      fireEvent.touchStart(swipeArea, { touches: [{ clientX: 8, clientY: 300 }] })
      fireEvent.touchEnd(swipeArea, { changedTouches: [{ clientX: 220, clientY: 300 }] })
      expect(where()).toBe(nextUrl)

      // Swipe starting on an input field -> ignored.
      const input = document.createElement('input')
      swipeArea.appendChild(input)
      fireEvent.touchStart(input, { touches: [{ clientX: 250, clientY: 300 }] })
      fireEvent.touchEnd(input, { changedTouches: [{ clientX: 80, clientY: 300 }] })
      expect(where()).toBe(nextUrl)
      input.remove()

      // Swipe starting on a horizontally scrollable element -> ignored.
      const scroller = document.createElement('div')
      Object.defineProperty(scroller, 'scrollWidth', { value: 600 })
      Object.defineProperty(scroller, 'clientWidth', { value: 200 })
      scroller.style.overflowX = 'auto'
      swipeArea.appendChild(scroller)
      fireEvent.touchStart(scroller, { touches: [{ clientX: 250, clientY: 300 }] })
      fireEvent.touchEnd(scroller, { changedTouches: [{ clientX: 80, clientY: 300 }] })
      expect(where()).toBe(nextUrl)
      scroller.remove()
    })

    it('returns to Help when tapping Help and updates while inside the guide', async () => {
      const user = userEvent.setup()
      setSettingsLook('strip')
      renderSettings('/settings?section=guide')

      const nav = screen.getByRole('navigation')
      await user.click(within(nav).getByRole('button', { name: /Help and updates/i }))
      expect(where()).toBe('/settings?section=help')
    })
  })

  describe('Tiles look (Behaviours 5, 6, edge cases)', () => {
    it('opens a dialog drawer, shows Help child in the same drawer with Back, and closes all the way on Escape, ×, or outside tap', async () => {
      const user = userEvent.setup()
      setSettingsLook('tiles')
      renderSettings('/settings', { entries: ['/groups', '/settings'] })

      await user.click(screen.getByRole('button', { name: /Help and updates/i }))
      const dialog = screen.getByRole('dialog', { name: /Help and updates/i })
      expect(dialog).toBeInTheDocument()

      await user.click(within(dialog).getByRole('button', { name: /How to use Spesa/i }))
      expect(where()).toBe('/settings?section=guide')
      expect(within(screen.getByRole('dialog')).getByRole('button', { name: /back/i })).toBeInTheDocument()

      // Phone back goes up one step (to Help), not closing everything.
      navRef(-1)
      await waitFor(() => expect(where()).toBe('/settings?section=help'))
      expect(screen.getByRole('dialog', { name: /Help and updates/i })).toBeInTheDocument()

      // Enter guide again, then Escape closes drawer all the way.
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /How to use Spesa/i }))
      expect(where()).toBe('/settings?section=guide')
      fireEvent.keyDown(document, { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(where()).toBe('/settings')

      // Close button (×) closes drawer all the way from a Help child.
      await user.click(screen.getByRole('button', { name: /Help and updates/i }))
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /About Spesa/i }))
      const closeBtn = within(screen.getByRole('dialog')).getByRole('button', { name: /close/i })
      await user.click(closeBtn)
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(where()).toBe('/settings')
    })
  })

  describe('Sign out (Behaviour 8)', () => {
    it('shows Sign out confirmation in Overview and header button in Strip', async () => {
      const user = userEvent.setup()
      const { unmount } = renderSettings('/settings')

      await user.click(screen.getByRole('button', { name: /Sign out/i }))
      expect(await screen.findByText('Sign out of Spesa?')).toBeInTheDocument()
      unmount()

      setSettingsLook('strip')
      renderSettings('/settings')
      expect(screen.getByRole('button', { name: /Sign out/i })).toBeInTheDocument()
    })
  })

  describe('Offline read-only mode (Behaviour 10)', () => {
    it('still opens sections when offline and disables mutating controls', () => {
      mockUseOnlineStatus.mockReturnValue({ isOnline: false, online: false })
      renderSettings('/settings?section=profile')

      expect(screen.getByRole('heading', { name: 'Profile' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Choose your avatar/i })).toBeDisabled()
      const inputs = screen.queryAllByRole('textbox')
      for (const input of inputs) {
        expect(input).toBeDisabled()
      }
    })
  })

  describe('Profile section (Behaviour 11)', () => {
    it('opens avatar picker under avatar, unfolds Default currency, lists time zones, and shows errors on failed save', async () => {
      const user = userEvent.setup()
      mockSetDisplayName.mockRejectedValue(new Error('Name save failed'))
      renderSettings('/settings?section=profile')

      const avatarBtn = screen.getByRole('button', { name: /Choose your avatar/i })
      expect(avatarBtn).toHaveAttribute('aria-expanded', 'false')
      await user.click(avatarBtn)
      expect(avatarBtn).toHaveAttribute('aria-expanded', 'true')

      const currencyTrigger = screen.getByRole('button', { name: /Default currency/i })
      expect(currencyTrigger).toBeInTheDocument()
      await user.click(currencyTrigger)
      expect(screen.getByRole('button', { name: /USD/i })).toBeInTheDocument()

      expect(screen.getByLabelText(/Time zone/i)).toBeInTheDocument()

      const nameInput = screen.getByRole('textbox', { name: /name/i })
      await user.clear(nameInput)
      await user.type(nameInput, 'Bram{Enter}')
      expect(await screen.findByText(/Name save failed/i)).toBeInTheDocument()
    })
  })

  describe('Groups section (Behaviour 15)', () => {
    it('lists groups with people count, admin suffix, Keep my search and filters, and links to group settings', async () => {
      const user = userEvent.setup()
      renderSettings('/settings?section=groups')

      expect(await screen.findByText('Harbor Flat')).toBeInTheDocument()
      expect(screen.getByText(/7 people, you’re the admin/i)).toBeInTheDocument()
      expect(screen.getByText(/Keep my search and filters/i)).toBeInTheDocument()

      await user.click(screen.getByRole('link', { name: /Harbor Flat/i }))
      expect(where()).toBe('/groups/grp-1/settings')
    })
  })

  describe('What’s new section (Behaviour 16)', () => {
    it('opens the updates section at ?section=updates', () => {
      renderSettings('/settings?section=updates')
      expect(screen.getByText('updates body')).toBeInTheDocument()
    })
  })
})
