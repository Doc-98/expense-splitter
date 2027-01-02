import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import SettleUp from './SettleUp'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupViewCache } from '../lib/groupViewCache'

// Black-box tests for "Picking your own items" on SettleUp (docs/brief/pick-your-own-items.md: point 30).
const { mockFrom, mockRpc, mockFetchAllGroupMembers, mockChannel, mockRemoveChannel, mockNavigate } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockNavigate: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: { from: mockFrom, rpc: mockRpc, channel: mockChannel, removeChannel: mockRemoveChannel },
}))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => mockNavigate,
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

let unfinishedBills

beforeEach(() => {
  unfinishedBills = []
  groupViewCache.clear()
  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'groups') {
      return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { id: 'group-1', name: 'Flat' }, error: null }) }) }) }
    }
    return { insert: () => Promise.resolve({ error: null }) }
  })
  mockRpc.mockReset().mockImplementation(async (fn) => {
    if (fn === 'get_group_balances') {
      return {
        data: [
          { member_id: 'member-alice', balance: '10.00' },
          { member_id: 'member-marta', balance: '-10.00' },
        ],
        error: null,
      }
    }
    if (fn === 'get_unfinished_bills') return { data: structuredClone(unfinishedBills), error: null }
    return { data: null, error: null }
  })
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  mockChannel.mockReset().mockImplementation(() => {
    const channel = { on: vi.fn(() => channel), subscribe: vi.fn(() => channel) }
    return channel
  })
  mockRemoveChannel.mockReset()
  mockNavigate.mockReset()
})

describe('SettleUp — unfinished bill notice (point 30)', () => {
  it('shows the warning when an unfinished bill exists', async () => {
    unfinishedBills = [{ id: 'b1', title: 'Esselunga' }]
    render(
      <CurrencyProvider>
        <SettleUp />
      </CurrencyProvider>
    )
    expect(await screen.findByText(/Esselunga isn['’]t finished yet, so this can still change\./i)).toBeInTheDocument()
  })

  it('shows no warning when all bills are finished', async () => {
    unfinishedBills = []
    render(
      <CurrencyProvider>
        <SettleUp />
      </CurrencyProvider>
    )
    await screen.findByText('Marta')
    expect(screen.queryByText(/isn't finished yet/i)).toBeNull()
  })
})
