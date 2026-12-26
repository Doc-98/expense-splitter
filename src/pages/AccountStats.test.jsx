import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import AccountStats from './AccountStats'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { accountStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { deviceTimeZone } from '../lib/statsApi'
import { setStatsPreferences } from '../lib/statsPreferences'

// Your Stats loads one get_account_stats payload (my own per-day figures in
// cents, departed groups' snapshots, category names, balances) and sums the
// days inside the selected period. The figures below are the brief's worked
// example (B5) for February 2026.
const { mockFrom, mockRpc, mockFetchThresholds } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockFetchThresholds: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom, rpc: mockRpc } }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('../lib/thresholds', () => ({ fetchThresholds: mockFetchThresholds }))
vi.mock('react-router-dom', () => ({
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

// A thenable query chain resolving to `result`, whatever filters are chained.
function query(result) {
  const chain = new Proxy(
    {},
    {
      get: (_target, prop) => (prop === 'then' ? (resolve, reject) => Promise.resolve(result).then(resolve, reject) : () => chain),
    }
  )
  return chain
}

const PAYLOAD = {
  version: 1,
  time_zone: 'Europe/Rome',
  groups: [
    { id: 'flat', name: 'Flat', is_personal: false, member_id: 'me-in-flat', balance: -37783 },
    { id: 'me', name: 'Me', is_personal: true, member_id: 'me-in-me', balance: 0 },
  ],
  categories: [
    { key: 'groceries', name: 'Groceries', color: 'teal' },
    { key: 'rent', name: 'Rent', color: 'blue' },
    { key: 'uncategorized', name: 'Uncategorized', color: null },
  ],
  days: [
    { day: '2026-02-01', group_id: 'flat', paid: 3500, consumed: 1283, categories: { groceries: 283, uncategorized: 1000 } },
    { day: '2026-02-01', group_id: 'me', paid: 250, consumed: 250, categories: { groceries: 250 } },
    { day: '2026-03-01', group_id: 'flat', paid: 0, consumed: 45000, categories: { rent: 45000 } },
  ],
  departed: [
    {
      snapshot_id: 'snap-1',
      group_id: 'old',
      group_name: 'Old trip',
      left_at: '2026-02-20T10:00:00+00:00',
      balance: -1230,
      balance_settled: false,
      days: [
        { day: '2026-01-15', paid: 0, consumed: 400, categories: {} },
        { day: '2026-02-03', paid: 1250, consumed: 625, categories: { groceries: 625 } },
      ],
    },
  ],
}
const EMPTY_PAYLOAD = { version: 1, time_zone: 'UTC', groups: [], categories: [], days: [], departed: [] }
let serverPayload

function statsRequests() {
  return mockRpc.mock.calls.filter(([fn]) => fn === 'get_account_stats').map(([, args]) => args)
}

beforeEach(() => {
  if (!document.getElementById('print-root')) {
    const printRoot = document.createElement('div')
    printRoot.id = 'print-root'
    document.body.appendChild(printRoot)
  }
  serverPayload = PAYLOAD
  mockFrom.mockReset().mockImplementation((table) => {
    if (table !== 'departure_snapshots') throw new Error(`unexpected table: ${table}`)
    return query({ data: null, error: null })
  })
  mockRpc.mockReset().mockImplementation(async (fn) => {
    if (fn !== 'get_account_stats') throw new Error(`unexpected rpc: ${fn}`)
    return { data: serverPayload, error: null }
  })
  mockFetchThresholds.mockReset().mockResolvedValue([])
  accountStatsPayloadCache.clear()
  localStorage.clear()
  setStatsPreferences({ defaultGranularity: 'month' })
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 1, 15, 12) })
})

afterEach(() => vi.useRealTimers())

function renderPage() {
  return render(
    <CurrencyProvider>
      <AccountStats />
    </CurrencyProvider>
  )
}

// The figure in the ring, and one of the two under it by its words.
const share = () => document.querySelector('.spending-ring-amount .visually-hidden')?.textContent
const pair = (words) => within(document.querySelector('.stats-pair')).getByText(words).parentElement
const shareIs = (text) => waitFor(() => expect(share()).toBe(text))
const openTab = (name) => fireEvent.click(screen.getByRole('button', { name }))
const tabNames = () => [...document.querySelectorAll('.stats-detail .stats-tabs .tab')].map((t) => t.textContent)
const rowOf = (name) => screen.getByText(name, { selector: '.stats-row-name, .stats-row-name *' }).closest('.stats-row')
// Through the sheet: the kind of period, then one of them.
function showPeriod(kind, choice) {
  fireEvent.click(screen.getByRole('button', { name: /Change period/ }))
  const sheet = within(screen.getByRole('dialog', { name: 'Show me' }))
  fireEvent.click(sheet.getByRole('button', { name: kind }))
  if (choice) fireEvent.click(sheet.getByRole('button', { name: choice }))
}

describe('Your Stats', () => {
  it('shows a loading placeholder, never "No stats yet", while the first load is in flight', async () => {
    renderPage()
    expect(screen.getByText('Loading your stats…')).toBeInTheDocument()
    expect(screen.queryByText('No stats yet')).not.toBeInTheDocument()
    await shareIs('€21.58')
    expect(screen.queryByText('Loading your stats…')).not.toBeInTheDocument()
  })

  it('links the Settings references to their own Settings sections', async () => {
    mockFetchThresholds.mockResolvedValue([{ id: 't1', category_name: 'Food', amount: '100' }])
    renderPage()
    expect(await screen.findByRole('link', { name: 'Settings → Budgets' })).toHaveAttribute('href', '/settings?section=budgets')
    expect(screen.getByRole('link', { name: 'Settings → Layout' })).toHaveAttribute('href', '/settings?section=layout')
  })

  it('shows the empty state, with a way to the groups list, when there is really nothing', async () => {
    serverPayload = EMPTY_PAYLOAD
    renderPage()
    expect(await screen.findByText('No stats yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to your groups' })).toHaveAttribute('href', '/')
  })

  it('sums the month from the payload: fronted, share, groups and categories', async () => {
    renderPage()
    await shareIs('€21.58')
    expect(pair('you fronted')).toHaveTextContent('€50.00')

    expect(rowOf('Groceries')).toHaveTextContent('€11.58')
    expect(rowOf('Uncategorized')).toHaveTextContent('€10.00')
    // March's rent is outside February.
    expect(screen.queryByText('Rent', { selector: '.stats-row-name' })).not.toBeInTheDocument()

    openTab('Groups')
    expect(within(rowOf('Flat')).getByText('€35.00')).toBeInTheDocument()
    expect(within(rowOf('Flat')).getByText('€12.83')).toBeInTheDocument()
    expect(within(rowOf('Me')).getAllByText('€2.50')).toHaveLength(2)
    expect(within(rowOf('Old trip (left)')).getByText('€12.50')).toBeInTheDocument()
    expect(within(rowOf('Old trip (left)')).getByText('€6.25')).toBeInTheDocument()
    expect(screen.getByText('you owe €12.30, left unsettled')).toBeInTheDocument()
  })

  it("shows the overall balance: each group's balance plus unsettled balances from groups left, whatever the period", async () => {
    renderPage()
    // -377.83 - 12.30
    await shareIs('€21.58')
    // In words, not with a sign.
    const owed = within(pair('you owe overall, as of now')).getByText('€390.13')
    expect(owed).toHaveClass('balance-negative')
  })

  it('loads everything through one get_account_stats call, never the bill lists or per-group balances', async () => {
    renderPage()
    await shareIs('€21.58')
    expect(statsRequests()).toEqual([{ time_zone: deviceTimeZone() }])
    expect(mockRpc.mock.calls.map(([fn]) => fn)).toEqual(['get_account_stats'])
    expect(mockFrom).not.toHaveBeenCalledWith('bills')
    expect(mockFrom).not.toHaveBeenCalledWith('group_members')
  })

  it('shows the cached figures on its first render, then revalidates', async () => {
    accountStatsPayloadCache.set(statsCacheKey('user-me', deviceTimeZone()), { payload: PAYLOAD, thresholds: [] })
    renderPage()
    // No await: painted from the cache before any request resolves.
    expect(share()).toBe('€21.58')
    expect(screen.queryByText('Loading your stats…')).not.toBeInTheDocument()
    await waitFor(() => expect(statsRequests()).toHaveLength(1))
  })

  it('marks a left group settled, then reloads', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Groups' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mark settled' }))
    expect(mockFrom).toHaveBeenCalledWith('departure_snapshots')
    await waitFor(() => expect(statsRequests()).toHaveLength(2))
  })

  it('shows a load error instead of an empty page', async () => {
    mockRpc.mockImplementation(async () => ({ data: null, error: { message: 'boom' } }))
    renderPage()
    expect(await screen.findByText(/Couldn't load your stats/)).toBeInTheDocument()
  })

  it('hides a left group with nothing in the period, and lists it again for all time', async () => {
    serverPayload = {
      ...PAYLOAD,
      departed: [
        ...PAYLOAD.departed,
        {
          snapshot_id: 'snap-2',
          group_id: 'summer',
          group_name: 'Summer 2025',
          left_at: '2025-09-01T10:00:00+00:00',
          balance: 0,
          balance_settled: true,
          days: [{ day: '2025-08-10', paid: 5000, consumed: 2500, categories: {} }],
        },
      ],
    }
    renderPage()
    await shareIs('€21.58')
    openTab('Groups')
    expect(screen.queryByText(/Summer 2025/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/Old trip/).length).toBeGreaterThan(0)

    showPeriod('All time')
    expect((await screen.findAllByText(/Summer 2025/)).length).toBeGreaterThan(0)
  })

  it('re-sums on a period switch without another get_account_stats call, and keeps the overall balance', async () => {
    renderPage()
    await shareIs('€21.58')

    showPeriod('All time')
    // 12.83 + 2.50 + 450.00 + 4.00 + 6.25
    await shareIs('€475.58')
    expect(pair('you owe overall, as of now')).toHaveTextContent('€390.13')

    showPeriod('Month', 'Feb')
    await shareIs('€21.58')
    showPeriod('Year', '2026')
    await shareIs('€475.58')
    expect(statsRequests()).toHaveLength(1)
  })

  it('updates the overall balance once a left group is marked settled', async () => {
    mockRpc.mockReset()
    mockRpc
      .mockResolvedValueOnce({ data: PAYLOAD, error: null })
      .mockResolvedValueOnce({ data: { ...PAYLOAD, departed: [{ ...PAYLOAD.departed[0], balance_settled: true }] }, error: null })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Groups' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mark settled' }))
    await waitFor(() => expect(pair('you owe overall, as of now')).toHaveTextContent('€377.83'))
    expect(screen.queryByRole('button', { name: 'Mark settled' })).not.toBeInTheDocument()
  })

  it('shows separate totals per currency with ISO codes and comparison badges, without summing EUR and JPY together', async () => {
    serverPayload = {
      version: 1,
      time_zone: 'UTC',
      groups: [
        { id: 'home', name: 'Home', is_personal: true, currency_code: 'EUR', member_id: 'm1', balance: 2000 },
        { id: 'tokyo', name: 'Tokyo', is_personal: false, currency_code: 'JPY', member_id: 'm2', balance: -500000 },
      ],
      categories: [{ key: 'food', name: 'Food', color: 'teal' }],
      days: [
        { day: '2026-01-05', group_id: 'home', paid: 2000, consumed: 2000, categories: { food: 2000 } },
        { day: '2026-02-05', group_id: 'home', paid: 2500, consumed: 2500, categories: { food: 2500 } },
        { day: '2026-02-06', group_id: 'tokyo', paid: 100000, consumed: 50000, categories: { food: 50000 } },
      ],
      departed: [],
    }
    mockFetchThresholds.mockResolvedValue([{ id: 't1', category_name: 'Food', amount: 100 }])
    renderPage()

    // The ring is in one currency, and the other is said in words under it.
    expect(await screen.findByRole('tab', { name: 'EUR' })).toHaveAttribute('aria-selected', 'true')
    expect(share()).toBe('€25.00')
    expect(pair('you fronted')).toHaveTextContent('€25.00 EUR')
    expect(pair("you're owed overall, as of now")).toHaveTextContent('€20.00 EUR')
    const others = document.querySelector('.stats-others')
    expect(others).toHaveTextContent(
      'Your share ¥500.00 JPY new, nothing in January, you fronted ¥1000.00 JPY new, nothing in January, you owe ¥5000.00 JPY overall'
    )
    // Compared within the currency on show: January's €20 to February's €25.
    expect(document.querySelector('.spending-ring-note')).toHaveTextContent('25% more than January')
    // Personal budgets show on the home/personal currency tab (EUR)
    expect(tabNames()).toEqual(['Categories', 'Groups', 'Budgets'])

    // Printable recap also carries per-currency totals and group currencies
    const printRoot = document.getElementById('print-root')
    expect(printRoot.textContent).toContain('€25.00 EUR, ¥1000.00 JPY')
    expect(printRoot.textContent).toContain('¥500.00 JPY')

    // Switching to JPY updates the categories to JPY and hides personal EUR budgets (never formatting €100 as ¥100)
    fireEvent.click(screen.getByRole('tab', { name: 'JPY' }))
    expect(screen.getByRole('tab', { name: 'JPY' })).toHaveAttribute('aria-selected', 'true')
    expect(share()).toBe('¥500.00')
    expect(rowOf('Food')).toHaveTextContent('¥500.00')
    expect(document.querySelector('.spending-ring-note')).toHaveTextContent('Nothing in January')
    expect(tabNames()).toEqual(['Categories', 'Groups'])

    // Switching back to EUR restores personal Budgets
    fireEvent.click(screen.getByRole('tab', { name: 'EUR' }))
    openTab('Budgets')
    expect(rowOf('Food')).toHaveTextContent('€25.00 of €100.00')
  })

  it('puts the category you choose in the ring, and lets go of it again', async () => {
    renderPage()
    await shareIs('€21.58')
    const groceries = screen.getByRole('button', { name: /^Groceries/ })
    fireEvent.click(groceries)
    expect(groceries).toHaveAttribute('aria-pressed', 'true')
    expect(share()).toBe('€11.58')
    expect(document.querySelector('.spending-ring-middle')).toHaveTextContent('54% of your share')
    fireEvent.click(groceries)
    expect(share()).toBe('€21.58')
  })

  it('has no Budgets tab once they are hidden in Settings', async () => {
    mockFetchThresholds.mockResolvedValue([{ id: 't1', category_name: 'Groceries', amount: 100 }])
    setStatsPreferences({ thresholdsPosition: 'hidden' })
    renderPage()
    await shareIs('€21.58')
    expect(tabNames()).toEqual(['Categories', 'Groups'])
  })

  it('lists the months of a year, with what you fronted in each', async () => {
    renderPage()
    await shareIs('€21.58')
    expect(tabNames()).not.toContain('Months')
    showPeriod('Year', '2026')
    openTab('Months')
    expect(within(document.querySelector('.stats-panel')).getByText('February 2026').closest('.stats-bar-row')).toHaveTextContent('€50.00')
  })

  it('formats printable recap in JPY when every group is JPY even if device currency is EUR', async () => {
    serverPayload = {
      version: 1,
      time_zone: 'UTC',
      groups: [{ id: 'tokyo', name: 'Tokyo', is_personal: false, currency_code: 'JPY', member_id: 'm2', balance: -50000 }],
      categories: [{ key: 'food', name: 'Food', color: 'teal' }],
      days: [{ day: '2026-02-06', group_id: 'tokyo', paid: 100000, consumed: 50000, categories: { food: 50000 } }],
      departed: [],
    }
    renderPage()
    await shareIs('¥500.00')
    expect(pair('you fronted')).toHaveTextContent('¥1000.00')
    const printRoot = document.getElementById('print-root')
    expect(printRoot.textContent).toContain('¥1000.00')
    expect(printRoot.textContent).toContain('you owe ¥500.00')
    expect(printRoot.textContent).not.toContain('€')
  })
})
