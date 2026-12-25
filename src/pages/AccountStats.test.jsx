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

const summaryValue = (text) => screen.findByText(text, { selector: '.stats-summary-value' })

describe('Your Stats', () => {
  it('shows a loading placeholder, never "No stats yet", while the first load is in flight', async () => {
    renderPage()
    expect(screen.getByText('Loading your stats…')).toBeInTheDocument()
    expect(screen.queryByText('No stats yet')).not.toBeInTheDocument()
    expect(await summaryValue('€50.00')).toBeInTheDocument()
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
    expect(await summaryValue('€50.00')).toBeInTheDocument()
    expect(screen.getByText('€21.58', { selector: '.stats-summary-value' })).toBeInTheDocument()

    const groups = within(document.querySelector('.stats-grid')).getByRole('heading', { name: 'By group' }).closest('section')
    const rowOf = (name) => within(groups).getByText(name, { exact: false }).closest('tr')
    expect(within(rowOf('Flat')).getByText('€35.00')).toBeInTheDocument()
    expect(within(rowOf('Flat')).getByText('€12.83')).toBeInTheDocument()
    expect(within(rowOf('Me')).getAllByText('€2.50')).toHaveLength(2)
    expect(within(rowOf('Old trip (left)')).getByText('€12.50')).toBeInTheDocument()
    expect(within(rowOf('Old trip (left)')).getByText('€6.25')).toBeInTheDocument()
    expect(within(groups).getByText('you owe €12.30, left unsettled')).toBeInTheDocument()

    const categories = within(document.querySelector('.stats-grid')).getByRole('heading', { name: 'By category' }).closest('section')
    expect(within(categories).getByText('Groceries').closest('.stats-bar-row')).toHaveTextContent('€11.58')
    expect(within(categories).getByText('Uncategorized').closest('.stats-bar-row')).toHaveTextContent('€10.00')
    // March's rent is outside February.
    expect(within(categories).queryByText('Rent')).not.toBeInTheDocument()
  })

  it("shows the overall balance: each group's balance plus unsettled balances from groups left, whatever the period", async () => {
    renderPage()
    // -377.83 - 12.30
    expect(await summaryValue(/390\.13/)).toBeInTheDocument()
    const tile = screen.getByText('€390.13', { selector: '.stats-summary-value' })
    expect(tile).toHaveClass('balance-negative')
    // In words, not with a sign.
    expect(tile.parentElement).toHaveTextContent('you owe overall (now)')
  })

  it('loads everything through one get_account_stats call, never the bill lists or per-group balances', async () => {
    renderPage()
    expect(await summaryValue('€50.00')).toBeInTheDocument()
    expect(statsRequests()).toEqual([{ time_zone: deviceTimeZone() }])
    expect(mockRpc.mock.calls.map(([fn]) => fn)).toEqual(['get_account_stats'])
    expect(mockFrom).not.toHaveBeenCalledWith('bills')
    expect(mockFrom).not.toHaveBeenCalledWith('group_members')
  })

  it('shows the cached figures on its first render, then revalidates', async () => {
    accountStatsPayloadCache.set(statsCacheKey('user-me', deviceTimeZone()), { payload: PAYLOAD, thresholds: [] })
    renderPage()
    // No await: painted from the cache before any request resolves.
    expect(screen.getByText('€50.00', { selector: '.stats-summary-value' })).toBeInTheDocument()
    expect(screen.queryByText('Loading your stats…')).not.toBeInTheDocument()
    await waitFor(() => expect(statsRequests()).toHaveLength(1))
  })

  it('marks a left group settled, then reloads', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Mark settled' }))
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
    expect(await summaryValue('€50.00')).toBeInTheDocument()
    expect(screen.queryByText(/Summer 2025/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/Old trip/).length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: 'All time' }))
    expect((await screen.findAllByText(/Summer 2025/)).length).toBeGreaterThan(0)
  })

  it('re-sums on a period switch without another get_account_stats call, and keeps the overall balance', async () => {
    renderPage()
    expect(await summaryValue('€50.00')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'All time' }))
    // 12.83 + 2.50 + 450.00 + 4.00 + 6.25
    expect(await summaryValue('€475.58')).toBeInTheDocument()
    expect(screen.getByText(/390\.13/, { selector: '.stats-summary-value' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Month' }))
    expect(await summaryValue('€21.58')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Year' }))
    expect(await summaryValue('€475.58')).toBeInTheDocument()
    expect(statsRequests()).toHaveLength(1)
  })

  it('updates the overall balance once a left group is marked settled', async () => {
    mockRpc.mockReset()
    mockRpc
      .mockResolvedValueOnce({ data: PAYLOAD, error: null })
      .mockResolvedValueOnce({ data: { ...PAYLOAD, departed: [{ ...PAYLOAD.departed[0], balance_settled: true }] }, error: null })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Mark settled' }))
    expect(await summaryValue(/377\.83/)).toBeInTheDocument()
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

    // Stacked summary tiles carry the multi-currency layout class and show EUR and JPY separately
    expect(await screen.findByRole('tab', { name: 'EUR' })).toBeInTheDocument()
    expect(document.querySelector('.stats-summary')).toHaveClass('is-multi-currency')
    expect(screen.getByRole('tab', { name: 'JPY' })).toBeInTheDocument()
    expect(screen.getAllByText('€25.00 EUR', { selector: '.stats-summary-value' })).toHaveLength(2)
    expect(screen.getByText('¥1000.00 JPY', { selector: '.stats-summary-value' })).toBeInTheDocument()
    expect(screen.getByText('¥500.00 JPY', { selector: '.stats-summary-value' })).toBeInTheDocument()
    const owed = screen.getByText('€20.00 EUR', { selector: '.stats-summary-value' })
    expect(owed.parentElement).toHaveTextContent("you're owed")
    const owing = screen.getByText('¥5000.00 JPY', { selector: '.stats-summary-value' })
    expect(owing.parentElement).toHaveTextContent('you owe')
    // Comparison badges remain visible per currency in multi-currency mode (+25% for EUR, new for JPY)
    expect(screen.getAllByText(/25% vs last period/).length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('new vs last period').length).toBeGreaterThanOrEqual(2)
    // Personal budgets show on the home/personal currency tab (EUR)
    expect(screen.getByRole('heading', { name: 'Budgets' })).toBeInTheDocument()

    // Printable recap also carries per-currency totals and group currencies
    const printRoot = document.getElementById('print-root')
    expect(printRoot.textContent).toContain('€25.00 EUR, ¥1000.00 JPY')
    expect(printRoot.textContent).toContain('¥500.00 JPY')

    // Switching to JPY updates By category to JPY and hides personal EUR budgets (never formatting €100 as ¥100)
    fireEvent.click(screen.getByRole('tab', { name: 'JPY' }))
    expect(screen.getByRole('tab', { name: 'JPY' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('¥500.00', { selector: '.stats-bar-value' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Budgets' })).not.toBeInTheDocument()

    // Switching back to EUR restores personal Budgets
    fireEvent.click(screen.getByRole('tab', { name: 'EUR' }))
    expect(screen.getByRole('heading', { name: 'Budgets' })).toBeInTheDocument()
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
    expect(await summaryValue('¥1000.00')).toBeInTheDocument()
    const printRoot = document.getElementById('print-root')
    expect(printRoot.textContent).toContain('¥1000.00')
    expect(printRoot.textContent).toContain('you owe ¥500.00')
    expect(printRoot.textContent).not.toContain('€')
  })
})
