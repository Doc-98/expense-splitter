import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import Settings from './Settings'
import GroupSettings from './GroupSettings'
import AccountStats from './AccountStats'
import Guide from './Guide'
import About from './About'
import ScanSettings from './ScanSettings'

const { mockFrom, mockRpc, mockSignOut } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockSignOut: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: mockFrom,
    rpc: mockRpc,
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null }),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      signOut: mockSignOut,
    },
  },
}))

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1', email: 'nadia@example.com' },
    displayName: 'Nadia',
    avatarIcon: null,
    updateDisplayName: vi.fn(),
    updateAvatarIcon: vi.fn(),
  }),
}))

vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: 'system',
    resolvedTheme: 'light',
    setTheme: vi.fn(),
  }),
}))

vi.mock('../context/CurrencyContext', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    useCurrency: () => ({
      code: 'EUR',
      currency: 'EUR',
      symbol: '€',
      setCurrency: vi.fn(),
      format: (n) => `€${Number(n ?? 0).toFixed(2)}`,
      formatCurrency: (n) => `€${Number(n ?? 0).toFixed(2)}`,
    }),
  }
})

vi.mock('../components/SettingsUpdatesSection', () => ({
  default: () => <div>Updates section stub</div>,
}))

function makeQueryChain(table, groupData) {
  const listResult = Promise.resolve({ data: [], error: null })
  const singleResult = Promise.resolve({
    data: table === 'groups' ? groupData : null,
    error: null,
  })
  const chain = {
    select: () => chain,
    eq: () => chain,
    neq: () => chain,
    in: () => chain,
    is: () => chain,
    order: () => chain,
    limit: () => chain,
    range: () => chain,
    gte: () => chain,
    lte: () => chain,
    single: () => singleResult,
    maybeSingle: () => singleResult,
    insert: () => Promise.resolve({ data: null, error: null }),
    update: () => chain,
    delete: () => chain,
    upsert: () => Promise.resolve({ data: null, error: null }),
    then: (onFulfilled, onRejected) => listResult.then(onFulfilled, onRejected),
  }
  return chain
}

function LocationSpy() {
  const loc = useLocation()
  return (
    <output data-testid="location-spy">
      {loc.pathname}
      {loc.search}
    </output>
  )
}

function findBackButton() {
  return (
    screen.queryByRole('button', { name: /back/i }) ??
    screen.queryByRole('link', { name: /back/i }) ??
    screen.getAllByRole('button').find((b) => /back|←/i.test(b.getAttribute('aria-label') || b.textContent || ''))
  )
}

function isTabActive(el) {
  return (
    el.getAttribute('aria-current') === 'page' ||
    el.getAttribute('aria-current') === 'true' ||
    el.getAttribute('aria-selected') === 'true' ||
    el.getAttribute('aria-pressed') === 'true' ||
    el.classList.contains('active')
  )
}

let groupRow

beforeEach(() => {
  localStorage.clear()
  if (!document.getElementById('print-root')) {
    const printRoot = document.createElement('div')
    printRoot.id = 'print-root'
    document.body.appendChild(printRoot)
  }
  groupRow = { id: 'group-1', name: 'Alpine Cabin', is_personal: false, created_by: 'user-1' }
  mockFrom.mockReset().mockImplementation((table) => makeQueryChain(table, groupRow))
  mockRpc.mockReset().mockResolvedValue({ data: [], error: null })
  mockSignOut.mockReset().mockResolvedValue({ error: null })
})

afterEach(() => {
  window.history.replaceState(null, '', '/')
  document.getElementById('print-root')?.remove()
})

describe('Settings — ?section= deep-linking (black-box spec)', () => {
  it('activates the Budgets tab when opened directly at /settings?section=budgets', async () => {
    render(
      <MemoryRouter initialEntries={['/settings?section=budgets']}>
        <Routes>
          <Route
            path="/settings"
            element={
              <>
                <Settings />
                <LocationSpy />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    const budgetsTab = await screen.findByRole('button', { name: /budgets/i })
    expect(isTabActive(budgetsTab)).toBe(true)
    expect(screen.getByTestId('location-spy')).toHaveTextContent('/settings?section=budgets')
  })

  it('syncs ?section= in the URL when switching tabs and preserves that tab on a fresh mount', async () => {
    const user = userEvent.setup({ delay: null })
    const { unmount } = render(
      <MemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route
            path="/settings"
            element={
              <>
                <Settings />
                <LocationSpy />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    const layoutTab = await screen.findByRole('button', { name: /layout/i })
    await user.click(layoutTab)
    expect(isTabActive(layoutTab)).toBe(true)

    const syncedUrl = screen.getByTestId('location-spy').textContent
    expect(syncedUrl).toMatch(/^\/settings\?section=[a-z0-9-]+$/i)

    // Simulate browser refresh at the synced URL
    unmount()
    render(
      <MemoryRouter initialEntries={[syncedUrl]}>
        <Routes>
          <Route
            path="/settings"
            element={
              <>
                <Settings />
                <LocationSpy />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    const layoutTabAfterRefresh = await within(screen.getByRole('navigation')).findByRole('button', { name: /^layout$/i })
    expect(isTabActive(layoutTabAfterRefresh)).toBe(true)
  })

  it('falls back safely without throwing when ?section= is unknown', async () => {
    render(
      <MemoryRouter initialEntries={['/settings?section=nonexistent-xyz']}>
        <Routes>
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </MemoryRouter>,
    )

    // Should render a valid default tab (Profile) without crashing
    const profileTab = await screen.findByRole('button', { name: /profile/i })
    expect(profileTab).toBeInTheDocument()
    expect(isTabActive(profileTab)).toBe(true)
  })
})

describe('GroupSettings — ?section= deep-linking (black-box spec)', () => {
  it('activates the requested tab on initial render and updates ?section= when switching tabs', async () => {
    const user = userEvent.setup({ delay: null })
    const { unmount } = render(
      <MemoryRouter initialEntries={['/groups/group-1/settings']}>
        <Routes>
          <Route
            path="/groups/:groupId/settings"
            element={
              <>
                <GroupSettings />
                <LocationSpy />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    const categoriesTab = await screen.findByRole('button', { name: /categories/i })
    await user.click(categoriesTab)
    expect(isTabActive(categoriesTab)).toBe(true)

    const syncedUrl = screen.getByTestId('location-spy').textContent
    expect(syncedUrl).toMatch(/^\/groups\/group-1\/settings\?section=[a-z0-9-]+$/i)

    // Simulate browser refresh at the synced URL
    unmount()
    render(
      <MemoryRouter initialEntries={[syncedUrl]}>
        <Routes>
          <Route
            path="/groups/:groupId/settings"
            element={
              <>
                <GroupSettings />
                <LocationSpy />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    const categoriesTabAfterRefresh = await screen.findByRole('button', { name: /categories/i })
    expect(isTabActive(categoriesTabAfterRefresh)).toBe(true)
  })

  it('falls back safely without throwing when ?section= is unknown', async () => {
    render(
      <MemoryRouter initialEntries={['/groups/group-1/settings?section=totally-invalid']}>
        <Routes>
          <Route path="/groups/:groupId/settings" element={<GroupSettings />} />
        </Routes>
      </MemoryRouter>,
    )

    const generalTab = await screen.findByRole('button', { name: /general/i })
    expect(generalTab).toBeInTheDocument()
    expect(isTabActive(generalTab)).toBe(true)
  })

  it('falls back safely on a personal space when ?section=members is requested', async () => {
    groupRow = { id: 'group-personal', name: 'Personal', is_personal: true, created_by: 'user-1' }

    render(
      <MemoryRouter initialEntries={['/groups/group-personal/settings?section=members']}>
        <Routes>
          <Route path="/groups/:groupId/settings" element={<GroupSettings />} />
        </Routes>
      </MemoryRouter>,
    )

    const generalTab = await screen.findByRole('button', { name: /general/i })
    await waitFor(() => expect(isTabActive(generalTab)).toBe(true))
    expect(screen.queryByRole('button', { name: /^members$/i })).not.toBeInTheDocument()
  })
})

describe('AccountStats — clickable Settings -> Budgets link (black-box spec)', () => {
  it('renders a clickable link to /settings?section=budgets', async () => {
    const todayIso = new Date().toISOString()
    const statsTables = {
      groups: [{ id: 'group-1', name: 'Alpine Cabin', is_personal: false }],
      group_members: [
        {
          id: 'member-1',
          group_id: 'group-1',
          user_id: 'user-1',
          active: true,
          groups: { id: 'group-1', name: 'Alpine Cabin', is_personal: false },
        },
      ],
      categories: [{ id: 'cat-1', group_id: 'group-1', name: 'Groceries', color: '#4f46e5' }],
      bills: [
        {
          id: 'bill-1',
          group_id: 'group-1',
          title: 'Market run',
          created_at: todayIso,
          paid_by: 'member-1',
          category_id: 'cat-1',
          bill_payers: [],
          items: [
            {
              id: 'item-1',
              bill_id: 'bill-1',
              name: 'Pasta',
              total_price: 20,
              category_id: 'cat-1',
              item_shares: [{ member_id: 'member-1', shares: 1 }],
            },
          ],
        },
      ],
      items: [
        {
          id: 'item-1',
          bill_id: 'bill-1',
          name: 'Pasta',
          total_price: 20,
          category_id: 'cat-1',
          item_shares: [{ member_id: 'member-1', shares: 1 }],
        },
      ],
      item_shares: [{ item_id: 'item-1', member_id: 'member-1', shares: 1 }],
      bill_payers: [],
      spending_thresholds: [
        { id: 'th-1', user_id: 'user-1', category_name: 'Groceries', amount: 100, monthly_limit: 100 },
      ],
      departure_snapshots: [],
    }

    mockFrom.mockImplementation((table) => {
      const rows = statsTables[table] ?? []
      const res = Promise.resolve({ data: rows, error: null })
      const chain = {
        select: () => chain,
        eq: () => chain,
        neq: () => chain,
        in: () => chain,
        is: () => chain,
        order: () => chain,
        limit: () => chain,
        range: () => chain,
        gte: () => chain,
        lte: () => chain,
        single: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        then: (onFulfilled, onRejected) => res.then(onFulfilled, onRejected),
      }
      return chain
    })

    mockRpc.mockResolvedValue({ data: statsTables.bills, error: null })

    render(
      <MemoryRouter initialEntries={['/stats']}>
        <Routes>
          <Route path="/stats" element={<AccountStats />} />
        </Routes>
      </MemoryRouter>,
    )

    const budgetLink = await screen.findByRole('link', { name: /settings.*budgets|budgets/i })
    expect(budgetLink).toHaveAttribute('href', '/settings?section=budgets')
  })
})

describe('Safe BackButton fallback (black-box spec)', () => {
  const pages = [
    { name: 'Settings', path: '/settings', element: <Settings /> },
    { name: 'Guide', path: '/guide', element: <Guide /> },
    { name: 'About', path: '/about', element: <About /> },
    { name: 'ScanSettings', path: '/scan-settings', element: <ScanSettings /> },
  ]

  for (const { name, path, element } of pages) {
    it(`${name}: falls back to "/" when window.history.state.idx === 0`, async () => {
      window.history.replaceState({ idx: 0 }, '', path)
      const user = userEvent.setup({ delay: null })

      render(
        <MemoryRouter initialEntries={['/previous-page', path]} initialIndex={1}>
          <Routes>
            <Route path="/" element={<LocationSpy />} />
            <Route path="/previous-page" element={<LocationSpy />} />
            <Route
              path={path}
              element={
                <>
                  {element}
                  <LocationSpy />
                </>
              }
            />
          </Routes>
        </MemoryRouter>,
      )

      const back = findBackButton()
      expect(back, `expected a back control on ${name}`).toBeTruthy()
      await user.click(back)

      await waitFor(() => expect(screen.getByTestId('location-spy')).toHaveTextContent('/'))
      expect(screen.getByTestId('location-spy').textContent).toBe('/')
    })

    it(`${name}: goes back in history when window.history.state.idx > 0`, async () => {
      window.history.replaceState({ idx: 2 }, '', path)
      const user = userEvent.setup({ delay: null })

      render(
        <MemoryRouter initialEntries={['/previous-page', path]} initialIndex={1}>
          <Routes>
            <Route path="/" element={<LocationSpy />} />
            <Route path="/previous-page" element={<LocationSpy />} />
            <Route
              path={path}
              element={
                <>
                  {element}
                  <LocationSpy />
                </>
              }
            />
          </Routes>
        </MemoryRouter>,
      )

      const back = findBackButton()
      expect(back, `expected a back control on ${name}`).toBeTruthy()
      await user.click(back)

      await waitFor(() => expect(screen.getByTestId('location-spy')).toHaveTextContent('/previous-page'))
    })
  }
})
