import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import GroupView from './GroupView'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupViewCache } from '../lib/groupViewCache'

// Black-box tests for "Picking your own items" on GroupView (docs/brief/pick-your-own-items.md:
// points 29 and 30). Invented names and amounts only.
const { mockFrom, mockRpc, mockChannel, mockRemoveChannel, mockNavigate, mockFetchAllGroupMembers } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockNavigate: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: { from: mockFrom, rpc: mockRpc, channel: mockChannel, removeChannel: mockRemoveChannel },
}))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/categories', () => ({ fetchCategories: () => Promise.resolve([]) }))
vi.mock('../lib/recurringBills', () => ({ processDueRecurringBills: () => Promise.resolve({ created: 0 }) }))
vi.mock('../lib/prefetchGroupSettings', () => ({ prefetchGroupSettings: () => {} }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: '/groups/group-1', state: null }),
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const MEMBERS = [
  { id: 'member-alice', userId: 'user-me', name: 'Alice', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-marta', userId: 'user-marta', name: 'Marta', avatarIcon: null, isGuest: false, active: true },
]

function makeBill(id, title, createdAt, picking = null) {
  return {
    id,
    group_id: 'group-1',
    title,
    note: null,
    created_at: createdAt,
    created_by: 'user-me',
    paid_by: 'member-alice',
    items: [
      {
        id: `item-${id}`,
        total_price: 30,
        category_id: null,
        item_shares: [
          { member_id: 'member-alice', shares: 1 },
          { member_id: 'member-marta', shares: 1 },
        ],
      },
    ],
    bill_payers: [],
    ...(picking ? { picking } : {}),
  }
}

let bills
let unfinishedBills
let balances
let onStatus

function makeChannel() {
  const channel = {
    on: vi.fn(() => channel),
    subscribe: vi.fn((cb) => {
      onStatus = cb
      return channel
    }),
  }
  return channel
}

async function renderLoaded() {
  render(
    <CurrencyProvider>
      <GroupView />
    </CurrencyProvider>
  )
  act(() => onStatus?.('SUBSCRIBED'))
  await waitFor(() => expect(screen.getByText(bills[0].title)).toBeInTheDocument())
}

beforeEach(() => {
  if (!document.getElementById('print-root')) {
    const printRoot = document.createElement('div')
    printRoot.id = 'print-root'
    document.body.appendChild(printRoot)
  }
  vi.useFakeTimers({ shouldAdvanceTime: true })
  bills = [
    makeBill('bill-1', 'Esselunga', '2027-01-02T10:00:00Z', {
      phase: 'picking',
      people: 6,
      done: 2,
      waiting: 4,
      left: 3,
      me: 'none',
    }),
    makeBill('bill-2', 'Trattoria', '2027-01-01T20:00:00Z', {
      phase: 'picking',
      people: 4,
      done: 1,
      waiting: 3,
      left: 2,
      me: 'some',
    }),
    makeBill('bill-3', 'Bakery', '2026-12-31T09:00:00Z', {
      phase: 'picking',
      people: 5,
      done: 2,
      waiting: 3,
      left: 1,
      me: 'done',
    }),
    makeBill('bill-4', 'Market', '2026-12-30T11:00:00Z', {
      phase: 'checking',
      people: 4,
      done: 4,
      waiting: 0,
      left: 3,
      me: 'done',
    }),
  ]
  unfinishedBills = [{ id: 'bill-1', title: 'Esselunga' }]
  balances = []
  onStatus = null
  mockRpc.mockReset().mockImplementation(async (fn) => {
    if (fn === 'get_group_balances') return { data: structuredClone(balances), error: null }
    if (fn === 'get_group_bills') return { data: structuredClone(bills), error: null }
    if (fn === 'get_unfinished_bills') return { data: structuredClone(unfinishedBills), error: null }
    return { data: null, error: null }
  })
  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'groups') {
      const group = { id: 'group-1', name: 'Flat', admin_id: 'member-alice', is_personal: false }
      return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: group, error: null }) }) }) }
    }
    return { delete: () => ({ eq: () => Promise.resolve({ error: null }) }) }
  })
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  mockChannel.mockReset().mockImplementation(() => makeChannel())
  mockRemoveChannel.mockReset()
  mockNavigate.mockReset()
  groupViewCache.clear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('GroupView — picking progress and links (point 29)', () => {
  it('shows picking status words and counts for none, some, done, and checking bills', async () => {
    await renderLoaded()

    expect(screen.getByText(/2 of 6 have picked/i)).toBeInTheDocument()
    expect(screen.getByText(/Pick yours/i)).toBeInTheDocument()
    expect(screen.getByText(/Finish yours/i)).toBeInTheDocument()
    expect(screen.getByText(/Waiting for 3/i)).toBeInTheDocument()
    expect(screen.getByText(/all have picked/i)).toBeInTheDocument()
    expect(screen.getByText(/3 to check/i)).toBeInTheDocument()
  })

  it('opens the pick page while picking is ongoing, and the bill page once checking', async () => {
    await renderLoaded()

    const esselungaLink = screen.getByText('Esselunga').closest('a')
    const marketLink = screen.getByText('Market').closest('a')
    expect(esselungaLink).toHaveAttribute('href', '/groups/group-1/bills/bill-1/pick')
    expect(marketLink).toHaveAttribute('href', '/groups/group-1/bills/bill-4')
  })
})

describe('GroupView — unfinished bill note under balance (point 30)', () => {
  it('warns under the balance when a bill is not finished yet (even if currently settled)', async () => {
    await renderLoaded()
    expect(await screen.findByText(/Esselunga isn['’]t finished yet, so this can still change\./i)).toBeInTheDocument()
  })

  it('warns under a non-zero balance when a bill is not finished yet', async () => {
    balances = [
      { member_id: 'member-alice', balance: '10.00' },
      { member_id: 'member-marta', balance: '-10.00' },
    ]
    await renderLoaded()
    expect(await screen.findByText(/Esselunga isn['’]t finished yet, so this can still change\./i)).toBeInTheDocument()
  })

  it('omits the unfinished warning when no bills are unfinished', async () => {
    unfinishedBills = []
    await renderLoaded()
    expect(screen.queryByText(/isn['’]t finished yet/i)).toBeNull()
  })
})
