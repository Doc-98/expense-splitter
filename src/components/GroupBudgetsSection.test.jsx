import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import GroupBudgetsSection from './GroupBudgetsSection'
import { useGroupBudgets } from '../lib/useGroupBudgets'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { accountStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { deviceTimeZone } from '../lib/statsApi'

const { mockRpc, mockFetchThresholds, mockFetchCategories } = vi.hoisted(() => ({
  mockRpc: vi.fn(),
  mockFetchThresholds: vi.fn(),
  mockFetchCategories: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({ supabase: { rpc: mockRpc } }))
vi.mock('../lib/thresholds', () => ({ fetchThresholds: mockFetchThresholds }))
vi.mock('../lib/categories', () => ({ fetchCategories: mockFetchCategories }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))

// I'm in two groups; both have a Groceries tag, only the beach trip has
// Going out. get_account_stats returns my own share per (day, group) in cents.
const BEACH_CATEGORIES = [
  { id: 'beach-food', name: 'Groceries', color: '#534195' },
  { id: 'beach-fun', name: 'Going out', color: '#c77510' },
]

function makePayload(extra = {}) {
  return {
    version: 1,
    time_zone: 'UTC',
    groups: [
      { id: 'beach', name: 'Beach', is_personal: false, member_id: 'me-beach', balance: 0 },
      { id: 'flat', name: 'Flat', is_personal: false, member_id: 'me-flat', balance: 0 },
    ],
    categories: [
      { key: 'going out', name: 'Going out', color: '#c77510' },
      { key: 'groceries', name: 'Groceries', color: '#534195' },
    ],
    days: [
      { day: '2026-10-03', group_id: 'beach', paid: 6000, consumed: 3000, categories: { groceries: 3000 } }, // my half: 30
      { day: '2026-10-10', group_id: 'flat', paid: 9000, consumed: 9000, categories: { groceries: 9000 } }, // 90
      { day: '2026-09-20', group_id: 'beach', paid: 5000, consumed: 5000, categories: { groceries: 5000 } }, // last month
    ],
    departed: [],
    ...extra,
  }
}

let payload
const statsCalls = () => mockRpc.mock.calls.filter(([fn]) => fn === 'get_account_stats')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 9, 15, 12)) // Thursday 15 October 2026
  accountStatsPayloadCache.clear()
  payload = makePayload()
  mockRpc.mockReset().mockImplementation(async (fn) => {
    if (fn !== 'get_account_stats') throw new Error(`unexpected rpc: ${fn}`)
    return { data: payload, error: null }
  })
  mockFetchCategories.mockReset().mockResolvedValue(BEACH_CATEGORIES)
  mockFetchThresholds.mockReset().mockResolvedValue([
    { category_name: 'Groceries', amount: 100 },
    { category_name: 'Transport', amount: 50 }, // no such tag in this group
  ])
})
afterEach(() => vi.useRealTimers())

// As Group stats does: the hook loads, the section shows.
function YourBudgets({ groupId, budgetPeriod }) {
  return <GroupBudgetsSection {...useGroupBudgets({ groupId, budgetPeriod })} budgetPeriod={budgetPeriod} />
}

function renderSection(props = {}) {
  return render(
    <MemoryRouter>
      <CurrencyProvider>
        <YourBudgets groupId="beach" budgetPeriod="month" {...props} />
      </CurrencyProvider>
    </MemoryRouter>
  )
}

describe('GroupBudgetsSection', () => {
  it("shows this group's budgets measured across every group, and how much was spent here", async () => {
    renderSection()
    expect(await screen.findByText('Your budgets')).toBeInTheDocument()
    // 30 here + 90 in the flat = 120 of a 100 cap: over.
    expect(screen.getByText('Groceries')).toBeInTheDocument()
    expect(screen.getByText(/120/)).toBeInTheDocument()
    expect(screen.getByText(/30.* in this group/)).toBeInTheDocument()
    expect(screen.queryByText('Transport')).not.toBeInTheDocument()
    // One payload call, never the bill lists.
    expect(mockRpc.mock.calls.map(([fn]) => fn)).toEqual(['get_account_stats'])
    expect(mockFetchCategories).toHaveBeenCalledWith('beach')
  })

  it('counts groups you have left too', async () => {
    payload = makePayload({
      departed: [
        {
          snapshot_id: 's',
          group_id: 'old',
          group_name: 'Old',
          balance: 0,
          balance_settled: true,
          days: [{ day: '2026-10-05', paid: 500, consumed: 500, categories: { groceries: 500 } }],
        },
      ],
    })
    renderSection()
    expect(await screen.findByText(/125/)).toBeInTheDocument()
    expect(screen.getByText(/30.* in this group/)).toBeInTheDocument()
  })

  it('paints from the payload Your Stats cached, then refreshes it', async () => {
    accountStatsPayloadCache.set(statsCacheKey('user-me', deviceTimeZone()), {
      payload: makePayload({ days: [{ day: '2026-10-03', group_id: 'beach', paid: 0, consumed: 1000, categories: { groceries: 1000 } }] }),
      thresholds: [],
    })
    let release
    mockRpc.mockImplementation(() => new Promise((resolve) => (release = () => resolve({ data: payload, error: null }))))
    renderSection()
    expect(await screen.findByText(/10\.00/, { selector: '.stats-bar-amount' })).toBeInTheDocument()
    await vi.waitFor(() => expect(release).toBeDefined())
    release()
    expect(await screen.findByText(/30.* in this group/)).toBeInTheDocument()
    expect(screen.getByText(/120/)).toBeInTheDocument()
    expect(statsCalls()).toHaveLength(1)
    // The shared entry keeps the thresholds Your Stats also reads.
    expect(accountStatsPayloadCache.get(statsCacheKey('user-me', deviceTimeZone())).thresholds).toHaveLength(2)
  })

  it('keeps the budgets on screen when a refresh fails after a cached paint', async () => {
    accountStatsPayloadCache.set(statsCacheKey('user-me', deviceTimeZone()), { payload: makePayload(), thresholds: [] })
    mockRpc.mockImplementation(async () => ({ data: null, error: { message: 'boom' } }))
    renderSection()
    expect(await screen.findByText('Your budgets')).toBeInTheDocument()
    await vi.waitFor(() => expect(statsCalls()).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.getByText('Your budgets')).toBeInTheDocument()
    expect(screen.queryByText(/Couldn.t load your budgets/)).not.toBeInTheDocument()
  })

  it('clears the error once a later load succeeds', async () => {
    mockRpc.mockImplementationOnce(async () => ({ data: null, error: { message: 'boom' } }))
    const { rerender } = renderSection()
    expect(await screen.findByText(/Couldn.t load your budgets/)).toBeInTheDocument()
    rerender(
      <MemoryRouter>
        <CurrencyProvider>
          <YourBudgets groupId="flat" budgetPeriod="month" />
        </CurrencyProvider>
      </MemoryRouter>
    )
    expect(await screen.findByText('Your budgets')).toBeInTheDocument()
    expect(screen.queryByText(/Couldn.t load your budgets/)).not.toBeInTheDocument()
  })

  it('recomputes for a new budget period without another request', async () => {
    const { rerender } = renderSection()
    expect(await screen.findByText(/this month\b/)).toBeInTheDocument()
    rerender(
      <MemoryRouter>
        <CurrencyProvider>
          <YourBudgets groupId="beach" budgetPeriod="week" />
        </CurrencyProvider>
      </MemoryRouter>
    )
    expect(await screen.findByText(/this week/)).toBeInTheDocument()
    expect(statsCalls()).toHaveLength(1)
    expect(mockFetchThresholds).toHaveBeenCalledTimes(1)
  })

  it('shows nothing when you are not in this group', async () => {
    payload = makePayload({ groups: [{ id: 'flat', name: 'Flat', is_personal: false, member_id: 'me-flat', balance: 0 }] })
    const { container } = renderSection()
    await vi.waitFor(() => expect(statsCalls()).toHaveLength(1))
    await vi.waitFor(() => expect(mockFetchCategories).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('shows a load error', async () => {
    mockRpc.mockImplementation(async () => ({ data: null, error: { message: 'boom' } }))
    renderSection()
    expect(await screen.findByText(/Couldn.t load your budgets/)).toBeInTheDocument()
  })

  it('scopes cross-group budget totals to the current group currency so JPY spend never leaks into an EUR budget', async () => {
    payload = makePayload({
      groups: [
        { id: 'beach', name: 'Beach', is_personal: false, currency_code: 'EUR', member_id: 'me-beach', balance: 0 },
        { id: 'tokyo', name: 'Tokyo', is_personal: false, currency_code: 'JPY', member_id: 'me-tokyo', balance: 0 },
      ],
      days: [
        { day: '2026-10-03', group_id: 'beach', paid: 6000, consumed: 3000, categories: { groceries: 3000 } },
        { day: '2026-10-10', group_id: 'tokyo', paid: 900000, consumed: 900000, categories: { groceries: 900000 } },
      ],
    })
    renderSection()
    expect(await screen.findByText('Your budgets')).toBeInTheDocument()
    // Only EUR spend (€30.00 of €100.00) counts — JPY ¥9,000 is excluded.
    expect(screen.getByText('€30.00', { selector: '.stats-bar-amount' })).toBeInTheDocument()
    expect(screen.getByText('€100.00', { selector: '.stats-bar-amount' })).toBeInTheDocument()
    expect(screen.queryByText(/9030|9000/)).not.toBeInTheDocument()
    expect(screen.getByText(/across all your groups in EUR/)).toBeInTheDocument()
  })

  it('shows nothing, and loads nothing more, without any budgets', async () => {
    mockFetchThresholds.mockResolvedValue([])
    const { container } = renderSection()
    await vi.waitFor(() => expect(mockFetchThresholds).toHaveBeenCalled())
    await Promise.resolve()
    expect(container).toBeEmptyDOMElement()
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockFetchCategories).not.toHaveBeenCalled()
  })
})
