import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BillView from './BillView'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'

const { db, mockFetchAllGroupMembers, mockNavigate, turnedApi } = vi.hoisted(() => ({
  db: {},
  mockFetchAllGroupMembers: vi.fn(),
  mockNavigate: vi.fn(),
  turnedApi: {
    asPayments: vi.fn(),
    turnIntoPayments: vi.fn(),
    turnIntoBills: vi.fn(),
    sayRealBills: vi.fn(),
    fetchBillsAndPeople: vi.fn(),
  },
}))

function query(table) {
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: () => chain,
    in: () => chain,
    single: () => chain,
    then: (resolve, reject) => {
      let data = []
      if (table === 'bills') data = db.bill
      if (table === 'groups') data = { is_personal: db.isPersonal }
      if (table === 'items') data = structuredClone(db.items)
      return Promise.resolve({ data, error: null }).then(resolve, reject)
    },
  }
  return chain
}

vi.mock('../supabaseClient', () => {
  const channel = { on: () => channel, subscribe: () => channel }
  return {
    supabase: {
      from: (table) => query(table),
      rpc: () => Promise.resolve({ data: null, error: null }),
      channel: () => channel,
      removeChannel: () => {},
    },
  }
})
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-alice' } }) }))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/readReceipt', () => ({ readReceipt: vi.fn(), serviceName: () => 'Free OCR' }))
vi.mock('../lib/categories', () => ({ fetchCategories: async () => [{ id: 'c1', name: 'Groceries', color: 'green' }] }))
vi.mock('../components/PrintableRecap', () => ({ PrintableBillRecap: () => null }))
vi.mock('../lib/turnedBills', () => turnedApi)
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1', billId: db.bill.id }),
  useNavigate: () => mockNavigate,
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const MEMBERS = [
  { id: 'm-alice', userId: 'user-alice', name: 'Alice', active: true, isGuest: false },
  { id: 'm-luca', name: 'Luca', active: true, isGuest: false },
  { id: 'm-marta', name: 'Marta', active: true, isGuest: false },
]
const shares = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))

const page = () => (
  <CurrencyProvider>
    <BillView />
  </CurrencyProvider>
)

async function renderBill() {
  const user = userEvent.setup({ delay: null })
  render(page())
  await waitFor(() => expect(screen.getByRole('button', { name: 'Edit the bill' })).toBeEnabled())
  return { user }
}

beforeEach(() => {
  clearAllLruCaches()
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  mockNavigate.mockReset()
  turnedApi.asPayments.mockReset().mockImplementation((ids) => ids.map((bill_id) => ({ bill_id, payment_id: `pay-${bill_id}` })))
  turnedApi.turnIntoPayments.mockReset().mockResolvedValue()
  turnedApi.sayRealBills.mockReset().mockResolvedValue()
  db.isPersonal = false
  db.bill = {
    id: 'bill-1',
    title: 'Debt',
    note: '',
    paid_by: 'm-alice',
    category_id: null,
    default_buyer_ids: null,
    created_at: '2026-09-27T20:00:00Z',
    bill_payers: [],
  }
  db.items = [
    {
      id: 'item-1',
      name: 'Debt',
      unit_price: '25.00',
      quantity: '1',
      total_price: '25.00',
      category_id: null,
      item_shares: shares('m-luca'),
    },
  ]
})

describe('BillView — payments among your bills', () => {
  it('asks "Did you just give Luca money?" when you paid and only Luca is on it', async () => {
    await renderBill()
    expect(screen.getByText('Did you just give Luca money?')).toBeInTheDocument()
  })

  it('asks "Did Luca just give you money?" when Luca paid and only you are on it', async () => {
    db.bill.title = 'Loan'
    db.bill.paid_by = 'm-luca'
    db.items[0].item_shares = shares('m-alice')
    await renderBill()
    expect(screen.getByText('Did Luca just give you money?')).toBeInTheDocument()
  })

  it('uses both names when neither side is you', async () => {
    db.bill.title = 'Prestito'
    db.bill.paid_by = 'm-luca'
    db.items[0].item_shares = shares('m-marta')
    await renderBill()
    expect(screen.getByText(/Did Luca just give Marta money\?/i)).toBeInTheDocument()
  })

  it('turns the bill into a payment and opens History on "Yes, a payment"', async () => {
    const { user } = await renderBill()
    await user.click(screen.getByRole('button', { name: 'Yes, a payment' }))
    await waitFor(() =>
      expect(turnedApi.turnIntoPayments).toHaveBeenCalledExactlyOnceWith('group-1', [
        { bill_id: 'bill-1', payment_id: 'pay-bill-1' },
      ])
    )
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(expect.stringContaining('/groups/group-1/history'), expect.anything())
    )
  })

  it('remembers it as a real bill on "No, a real bill"', async () => {
    const { user } = await renderBill()
    await user.click(screen.getByRole('button', { name: 'No, a real bill' }))
    await waitFor(() => expect(turnedApi.sayRealBills).toHaveBeenCalledExactlyOnceWith('group-1', ['bill-1'], true))
    await waitFor(() => expect(screen.queryByText('Did you just give Luca money?')).not.toBeInTheDocument())
  })

  it('does not ask on a bill with a normal name or without the one-to-one shape', async () => {
    db.bill.title = 'Dinner'
    const first = await renderBill()
    expect(screen.queryByText(/just give .* money\?/i)).not.toBeInTheDocument()
    await first.user.click(screen.getByRole('button', { name: 'Edit the bill' }))
    // While editing, any bill with the shape still offers "Turn it into a payment".
    expect(screen.getByRole('button', { name: 'Turn it into a payment' })).toBeInTheDocument()
  })

  it('does not ask or offer "Turn it into a payment" when the bill does not have the shape', async () => {
    db.bill.title = 'Debt'
    db.items[0].item_shares = shares('m-alice', 'm-luca')
    const { user } = await renderBill()
    expect(screen.queryByText(/just give .* money\?/i)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Edit the bill' }))
    expect(screen.queryByRole('button', { name: 'Turn it into a payment' })).not.toBeInTheDocument()
  })
})
