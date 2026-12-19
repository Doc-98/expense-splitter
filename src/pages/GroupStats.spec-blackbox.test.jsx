import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupStats from './GroupStats'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'

const {
  mockFrom,
  mockRpc,
  mockFetchAllGroupMembers,
  mockFetchCategories,
  mockNavigate,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
  mockFetchCategories: vi.fn(),
  mockNavigate: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: { from: mockFrom, rpc: mockRpc },
}))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/categories', () => ({ fetchCategories: mockFetchCategories }))
vi.mock('../components/GroupBudgetsSection', () => ({
  default: ({ budgetPeriod }) => <section>Your budgets ({budgetPeriod})</section>,
}))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => mockNavigate,
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const M_A = 'aaaa0001-0000-4000-8000-000000000001'
const M_B = 'bbbb0002-0000-4000-8000-000000000002'
const M_GI = 'cccc0003-0000-4000-8000-000000000003'
const M_C = 'dddd0004-0000-4000-8000-000000000004'

const CAT_GROCERIES = 'cat00001-0000-4000-8000-000000000001'
const CAT_HOUSEHOLD = 'cat00002-0000-4000-8000-000000000002'
const CAT_RENT = 'cat00003-0000-4000-8000-000000000003'

const B5_MEMBERS = [
  { id: M_A, userId: 'user-a', name: 'Alice', avatarIcon: null, isGuest: false, active: true },
  { id: M_B, userId: 'user-b', name: 'Bob', avatarIcon: null, isGuest: false, active: true },
  { id: M_GI, userId: null, name: 'Gianna', avatarIcon: null, isGuest: true, active: true },
  { id: M_C, userId: 'user-c', name: 'Carla', avatarIcon: null, isGuest: false, active: false },
]

const B5_CATEGORIES = [
  { id: CAT_GROCERIES, name: 'Groceries', color: 'teal' },
  { id: CAT_HOUSEHOLD, name: 'Household', color: 'amber' },
  { id: CAT_RENT, name: 'Rent', color: 'indigo' },
]

function b5Payload() {
  return {
    version: 1,
    time_zone: 'Europe/Rome',
    days: [
      {
        day: '2026-02-01',
        bill_count: 2,
        total: 4500,
        categories: {
          [CAT_GROCERIES]: 900,
          [CAT_HOUSEHOLD]: 600,
          uncategorized: 3000,
        },
        members: {
          [M_A]: { paid: 3500, consumed: 1283 },
          [M_B]: { paid: 1000, consumed: 1683 },
          [M_GI]: { paid: 0, consumed: 533 },
          [M_C]: { paid: 0, consumed: 1000 },
        },
        top_bills: [
          {
            id: 'bill-dinner',
            title: 'Dinner',
            created_at: '2026-02-01T19:00:00+00:00',
            total: 3000,
            payer_ids: [M_A, M_B],
          },
          {
            id: 'bill-super',
            title: 'Supermarket',
            created_at: '2026-01-31T23:30:00+00:00',
            total: 1500,
            payer_ids: [M_A],
          },
        ],
      },
      {
        day: '2026-02-10',
        bill_count: 1,
        total: 0,
        categories: {},
        members: {
          [M_GI]: { paid: 0, consumed: 0 },
        },
        top_bills: [
          {
            id: 'bill-empty',
            title: 'Empty',
            created_at: '2026-02-10T10:00:00+00:00',
            total: 0,
            payer_ids: [M_GI],
          },
        ],
      },
      {
        day: '2026-03-01',
        bill_count: 1,
        total: 90000,
        categories: {
          [CAT_RENT]: 90000,
        },
        members: {
          [M_A]: { paid: 0, consumed: 45000 },
          [M_B]: { paid: 90000, consumed: 45000 },
        },
        top_bills: [
          {
            id: 'bill-rent',
            title: 'Rent',
            created_at: '2026-02-28T23:30:00+00:00',
            total: 90000,
            payer_ids: [M_B],
          },
        ],
      },
    ],
  }
}

let groupRowResult
let statsRpcResult

function groupsTable() {
  return {
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve(groupRowResult),
        maybeSingle: () => Promise.resolve(groupRowResult),
      }),
    }),
  }
}

function renderPage() {
  const result = render(
    <CurrencyProvider>
      <GroupStats />
    </CurrencyProvider>
  )
  return { ...result, page: within(result.container) }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 1, 15, 12, 0, 0))

  clearAllLruCaches()
  localStorage.clear()
  sessionStorage.clear()

  if (!document.getElementById('print-root')) {
    const printRoot = document.createElement('div')
    printRoot.id = 'print-root'
    document.body.appendChild(printRoot)
  }

  groupRowResult = { data: { id: 'group-1', name: 'Flat', is_personal: false }, error: null }
  statsRpcResult = { data: b5Payload(), error: null }

  mockNavigate.mockReset()
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(B5_MEMBERS)
  mockFetchCategories.mockReset().mockResolvedValue(B5_CATEGORIES)
  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'groups') return groupsTable()
    throw new Error(`unexpected table: ${table}`)
  })
  mockRpc.mockReset().mockImplementation((fn) => {
    if (fn === 'get_group_stats') return Promise.resolve(statsRpcResult)
    throw new Error(`unexpected rpc: ${fn}`)
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('GroupStats (RPC-backed)', () => {
  it('renders B5 worked-example figures for Feb 2026 and By month on All/Year', async () => {
    const user = userEvent.setup({ delay: null })
    const { page } = renderPage()

    // Summary figures: total €45.00, 3 bills, avg €15.00
    await page.findByText('€45.00')
    expect(page.getAllByText('€15.00').length).toBeGreaterThanOrEqual(1)
    expect(page.getByText('3')).toBeInTheDocument()

    // By person: Alice, Bob, Gianna (guest), Carla (left)
    expect(page.getByText('By person')).toBeInTheDocument()
    expect(page.getByText('€35.00')).toBeInTheDocument()
    expect(page.getByText('€12.83')).toBeInTheDocument()
    expect(page.getAllByText('€10.00').length).toBeGreaterThanOrEqual(2)
    expect(page.getByText('€16.83')).toBeInTheDocument()
    expect(page.getByText('€5.33')).toBeInTheDocument()
    expect(page.getByText('Gianna').closest('tr, li, div')).toHaveTextContent(/Gianna.*\(guest\)/)
    expect(page.getByText('Carla').closest('tr, li, div')).toHaveTextContent(/Carla.*\(left\)/)

    // By category: Uncategorized €30.00, Groceries €9.00, Household €6.00
    expect(page.getByText('Uncategorized')).toBeInTheDocument()
    expect(page.getByText('Groceries')).toBeInTheDocument()
    expect(page.getByText('Household')).toBeInTheDocument()
    expect(page.getByText('€9.00')).toBeInTheDocument()
    expect(page.getByText('€6.00')).toBeInTheDocument()

    // Biggest bills: Dinner €30.00 (Alice, Bob), Supermarket €15.00 (Alice), Empty €0.00 (Gianna)
    expect(page.getByText('Biggest bills')).toBeInTheDocument()
    const dinnerItem = page.getByText('Dinner').closest('li')
    expect(within(dinnerItem).getByText('€30.00')).toBeInTheDocument()
    expect(within(dinnerItem).getByText(/Alice.*Bob/)).toBeInTheDocument()

    const superItem = page.getByText('Supermarket').closest('li')
    expect(within(superItem).getByText('€15.00')).toBeInTheDocument()
    expect(within(superItem).getByText(/Alice/)).toBeInTheDocument()

    expect(page.getByText('Empty')).toBeInTheDocument()

    // Switch to Year to check By month section and full 2026 totals
    await user.click(page.getByRole('button', { name: 'Year' }))
    expect(await page.findByText('By month')).toBeInTheDocument()
    expect(page.getByText('€945.00')).toBeInTheDocument()
    expect(page.getAllByText('€900.00').length).toBeGreaterThanOrEqual(1)
  })

  it('calls only get_group_stats and never get_group_bills or get_group_balances', async () => {
    const { page } = renderPage()
    await page.findByText('€45.00')

    const rpcNames = mockRpc.mock.calls.map(([fn]) => fn)
    expect(rpcNames).toEqual(['get_group_stats'])
    expect(rpcNames).not.toContain('get_group_bills')
    expect(rpcNames).not.toContain('get_group_balances')
    expect(mockRpc).toHaveBeenCalledWith('get_group_stats', {
      target_group_id: 'group-1',
      time_zone: expect.any(String),
    })
  })

  it('never shows "Still loading full history" in Month, Year, or All views', async () => {
    const user = userEvent.setup({ delay: null })
    const { page } = renderPage()
    await page.findByText('€45.00')
    expect(page.queryByText(/Still loading full history/i)).not.toBeInTheDocument()

    await user.click(page.getByRole('button', { name: 'Year' }))
    expect(page.queryByText(/Still loading full history/i)).not.toBeInTheDocument()

    await user.click(page.getByRole('button', { name: 'All time' }))
    expect(page.queryByText(/Still loading full history/i)).not.toBeInTheDocument()
  })

  it('hides "By person" and "paid by" names in "Biggest bills" for personal groups', async () => {
    groupRowResult = { data: { id: 'group-1', name: 'Me', is_personal: true }, error: null }
    const { page } = renderPage()
    await page.findByText('€45.00')

    expect(page.queryByText('By person')).not.toBeInTheDocument()
    // Biggest bills stays visible, with "paid by" names hidden for personal groups (G8)
    expect(page.getByText('Biggest bills')).toBeInTheDocument()
    const dinnerItem = page.getByText('Dinner').closest('li')
    expect(within(dinnerItem).getByText('€30.00')).toBeInTheDocument()
    expect(within(dinnerItem).queryByText(/paid by/i)).not.toBeInTheDocument()
    // Category breakdown is still shown
    expect(page.getByText('Groceries')).toBeInTheDocument()
  })

  it('navigates home with unavailable notice when get_group_stats returns null', async () => {
    statsRpcResult = { data: null, error: null }
    renderPage()

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/', {
        state: { notice: 'This group is no longer available.' },
      })
    })
  })

  it('shows "Couldn\'t load stats: ..." when get_group_stats errors', async () => {
    statsRpcResult = { data: null, error: { code: '50000', message: 'database offline' } }
    const { page } = renderPage()

    expect(await page.findByText(/Couldn't load stats: database offline/)).toBeInTheDocument()
  })

  it('updates figures client-side across period changes without firing extra get_group_stats RPC calls', async () => {
    const user = userEvent.setup({ delay: null })
    const { page } = renderPage()
    await page.findByText('€45.00')
    expect(mockRpc).toHaveBeenCalledTimes(1)

    await user.click(page.getByRole('button', { name: 'All time' }))
    expect(await page.findByText('€945.00')).toBeInTheDocument()

    await user.click(page.getByRole('button', { name: 'Month' }))
    expect(await page.findByText('€45.00')).toBeInTheDocument()

    await user.click(page.getByRole('button', { name: 'Year' }))
    expect(await page.findByText('€945.00')).toBeInTheDocument()

    expect(mockRpc).toHaveBeenCalledTimes(1)
  })
})
