import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import History from './History'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupHistoryCache } from '../lib/groupHistoryCache'
import { HISTORY_LOOKS, setHistoryLook } from '../lib/paymentLooks'

const { mockFrom, mockFetchAllGroupMembers, mockNavigate, turnedApi } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
  mockNavigate: vi.fn(),
  turnedApi: {
    turnIntoBills: vi.fn(),
    turnIntoPayments: vi.fn(),
    asPayments: vi.fn(),
    sayRealBills: vi.fn(),
    fetchBillsAndPeople: vi.fn(),
  },
}))

vi.mock('../supabaseClient', () => {
  const channel = { on: () => channel, subscribe: () => channel }
  return { supabase: { from: mockFrom, channel: () => channel, removeChannel: () => {} } }
})
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/turnedBills', () => turnedApi)
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' }, session: {} }) }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: '/groups/group-1/history', search: '', state: null }),
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const MEMBERS = [
  { id: 'me', userId: 'user-me', name: 'Alice', active: true },
  { id: 'luca', userId: 'user-luca', name: 'Luca', active: true },
]

const REGULAR_PAYMENTS = [
  {
    id: 'p1',
    from_member: 'luca',
    to_member: 'me',
    amount: '10.00',
    created_by: 'user-luca',
    created_at: new Date('2025-12-18T09:15:00').toISOString(),
  },
]

function paymentsTable(rowsData) {
  const rows = {
    eq: () => rows,
    order: () => rows,
    range: (from, to) => Promise.resolve({ data: rowsData.slice(from, to + 1), count: rowsData.length, error: null }),
  }
  return { select: () => rows, delete: () => ({ eq: () => Promise.resolve({ error: null }) }) }
}

beforeEach(() => {
  localStorage.clear()
  groupHistoryCache.clear()
  vi.stubGlobal('matchMedia', (query) => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {} }))
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  turnedApi.turnIntoBills.mockReset().mockResolvedValue()
  mockFrom.mockReset().mockImplementation((table) =>
    table === 'groups'
      ? { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { id: 'group-1', name: 'Casa' }, error: null }) }) }) }
      : paymentsTable(REGULAR_PAYMENTS)
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// NOTE: Turned-bill payment row tests ("Was a bill called “Debt”. You turned it into a payment today."
// and "Turn back into a bill" calling turnIntoBills) cannot be written strictly black-box because
// docs/brief/payments-among-your-bills.md does not specify the column/field names on a payment row
// that carry the original bill title and when it was turned.

describe.each(HISTORY_LOOKS)('History — regular payment vs turned bill (%s)', (look) => {
  beforeEach(() => setHistoryLook(look))

  it('shows "Undo" and not "Turn back into a bill" for a regular payment', async () => {
    const user = userEvent.setup({ delay: null })
    render(
      <CurrencyProvider>
        <History />
      </CurrencyProvider>
    )
    const luca = await screen.findByRole('button', { name: /Luca.*paid you/ })
    await user.click(luca)
    expect(within(luca.parentElement).getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    expect(within(luca.parentElement).queryByRole('button', { name: /Turn back into a bill/i })).not.toBeInTheDocument()
  })
})
