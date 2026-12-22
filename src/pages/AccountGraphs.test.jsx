import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AccountGraphs from './AccountGraphs'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { accountStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { deviceTimeZone } from '../lib/statsApi'

// Your Graphs loads the same get_account_stats payload as Your Stats (my own
// consumed share per day in cents, departed groups' days, category names and
// colours) and never the bill lists.
const { mockRpc } = vi.hoisted(() => ({ mockRpc: vi.fn() }))

vi.mock('../supabaseClient', () => ({ supabase: { rpc: mockRpc } }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('react-router-dom', () => ({
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

function makePayload(extraDays = []) {
  return {
    version: 1,
    time_zone: 'UTC',
    groups: [
      { id: 'flat', name: 'Flat', is_personal: false, member_id: 'a', balance: 0 },
      { id: 'me', name: 'Me', is_personal: true, member_id: 'b', balance: 0 },
    ],
    categories: [
      { key: 'groceries', name: 'Groceries', color: '#534195' },
      { key: 'rent', name: 'Rent', color: '#2384d8' },
      { key: 'uncategorized', name: 'Uncategorized', color: null },
    ],
    days: [
      { day: '2026-02-01', group_id: 'flat', paid: 3500, consumed: 1283, categories: { groceries: 283, uncategorized: 1000 } },
      { day: '2026-02-01', group_id: 'me', paid: 250, consumed: 250, categories: { groceries: 250 } },
      { day: '2026-03-01', group_id: 'flat', paid: 0, consumed: 45000, categories: { rent: 45000 } },
      ...extraDays,
    ],
    departed: [
      {
        snapshot_id: 's',
        group_id: 'old',
        group_name: 'Old trip',
        balance: 0,
        balance_settled: true,
        days: [{ day: '2026-02-03', paid: 1250, consumed: 625, categories: { groceries: 625 } }],
      },
    ],
  }
}

let serverPayload
const statsRequests = () => mockRpc.mock.calls.filter(([fn]) => fn === 'get_account_stats').map(([, args]) => args)
const periodTotal = () => document.querySelector('.graphs-period-total')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 1, 15, 12) })
  serverPayload = makePayload()
  mockRpc.mockReset().mockImplementation(async (fn) => {
    if (fn !== 'get_account_stats') throw new Error(`unexpected rpc: ${fn}`)
    return { data: serverPayload, error: null }
  })
  accountStatsPayloadCache.clear()
})
afterEach(() => vi.useRealTimers())

function renderPage() {
  return render(
    <CurrencyProvider>
      <AccountGraphs />
    </CurrencyProvider>
  )
}

describe('Account Graphs', () => {
  it('shows my own share for the year, live and departed groups together, from one get_account_stats call', async () => {
    renderPage()
    expect(screen.getByText('Loading graphs…')).toBeInTheDocument()
    // 12.83 + 2.50 + 450.00 + 6.25
    await waitFor(() => expect(periodTotal()).toHaveTextContent('€471.58 total spent this period'))
    expect(statsRequests()).toEqual([{ time_zone: deviceTimeZone() }])
    expect(mockRpc.mock.calls.map(([fn]) => fn)).toEqual(['get_account_stats'])
  })

  it('paints from the payload Your Stats cached before any request resolves', () => {
    accountStatsPayloadCache.set(statsCacheKey('user-me', deviceTimeZone()), { payload: makePayload(), thresholds: [] })
    renderPage()
    expect(screen.queryByText('Loading graphs…')).not.toBeInTheDocument()
    expect(periodTotal()).toHaveTextContent('€471.58')
  })

  it('refreshes the shared entry without losing what Your Stats keeps in it', async () => {
    accountStatsPayloadCache.set(statsCacheKey('user-me', deviceTimeZone()), { payload: makePayload(), thresholds: [{ id: 't' }] })
    serverPayload = makePayload([{ day: '2026-04-01', group_id: 'me', paid: 100, consumed: 100, categories: {} }])
    renderPage()
    await waitFor(() => expect(periodTotal()).toHaveTextContent('€472.58'))
    expect(accountStatsPayloadCache.get(statsCacheKey('user-me', deviceTimeZone())).thresholds).toEqual([{ id: 't' }])
  })

  it('filters by category key and shows the payload display names in the pie', async () => {
    const user = userEvent.setup({ delay: null, advanceTimers: () => {} })
    renderPage()
    await waitFor(() => expect(periodTotal()).toHaveTextContent('€471.58'))
    const select = screen.getByLabelText('Category')
    // Includes Uncategorized when uncategorized spending exists, matching GroupGraphs.
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'All spending',
      'Groceries',
      'Rent',
      'Uncategorized',
    ])
    await user.selectOptions(select, 'groceries')
    // 2.83 + 2.50 + 6.25
    expect(periodTotal()).toHaveTextContent('€11.58 Groceries spent this period')
  })

  it('lists a category only a departed group had, and capitalises Uncategorized in the pie', async () => {
    serverPayload = makePayload()
    serverPayload.categories.push({ key: 'ski pass', name: 'Ski pass', color: null })
    serverPayload.departed[0].days[0].categories = { 'ski pass': 625 }
    renderPage()
    await waitFor(() => expect(periodTotal()).toHaveTextContent('€471.58'))
    const select = screen.getByLabelText('Category')
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toContain('Ski pass')
    expect(screen.getAllByRole('button', { name: /^Uncategorized: €10\.00/ }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /^uncategorized:/ })).not.toBeInTheDocument()
  })

  it('does not use a payload cached for another time zone', () => {
    accountStatsPayloadCache.set(statsCacheKey('user-me', 'Not/AZone'), { payload: makePayload(), thresholds: [] })
    renderPage()
    expect(screen.getByText('Loading graphs…')).toBeInTheDocument()
  })

  it('sums cents per day before converting, so two €3.33 days make €6.66', async () => {
    serverPayload = {
      ...makePayload(),
      days: [
        { day: '2026-02-01', group_id: 'flat', paid: 333, consumed: 333, categories: {} },
        { day: '2026-02-02', group_id: 'flat', paid: 333, consumed: 333, categories: {} },
      ],
      departed: [],
    }
    renderPage()
    await waitFor(() => expect(periodTotal()).toHaveTextContent('€6.66 total'))
  })

  it('shows a load error', async () => {
    mockRpc.mockImplementation(async () => ({ data: null, error: { message: 'boom' } }))
    renderPage()
    expect(await screen.findByText(/boom/)).toBeInTheDocument()
  })

  it('splits graphs by currency tab when groups use multiple currencies', async () => {
    const user = userEvent.setup({ delay: null, advanceTimers: () => {} })
    serverPayload = {
      version: 1,
      time_zone: 'UTC',
      groups: [
        { id: 'home', name: 'Home', is_personal: true, currency_code: 'EUR', member_id: 'a', balance: 0 },
        { id: 'tokyo', name: 'Tokyo', is_personal: false, currency_code: 'JPY', member_id: 'b', balance: 0 },
      ],
      categories: [{ key: 'food', name: 'Food', color: '#534195' }],
      days: [
        { day: '2026-02-01', group_id: 'home', paid: 2500, consumed: 2500, categories: { food: 2500 } },
        { day: '2026-02-02', group_id: 'tokyo', paid: 50000, consumed: 50000, categories: { food: 50000 } },
      ],
      departed: [],
    }
    renderPage()
    await waitFor(() => expect(periodTotal()).toHaveTextContent('€25.00 total spent this period'))
    await user.click(screen.getByRole('tab', { name: 'JPY' }))
    await waitFor(() => expect(periodTotal()).toHaveTextContent('¥500.00 total spent this period'))
  })
})
