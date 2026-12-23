import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import BillView from '../pages/BillView'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'
import { billViewCache } from '../lib/billViewCache'

const { db, mockFetchAllGroupMembers } = vi.hoisted(() => ({
  db: {},
  mockFetchAllGroupMembers: vi.fn(),
}))

function query(table) {
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: () => chain,
    neq: () => chain,
    single: () => chain,
    then: (resolve, reject) => {
      let data = []
      if (table === 'bills') data = db.bill
      else if (table === 'groups') data = db.group
      else if (table === 'items') data = structuredClone(db.items)
      else if (table === 'bill_payers') data = db.billPayers ?? []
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
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/categories', () => ({ fetchCategories: async () => [] }))
vi.mock('../components/ScanReceiptButton', () => ({ default: () => null }))
vi.mock('../components/PrintableRecap', () => ({ PrintableBillRecap: () => null }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1', billId: 'bill-1' }),
  useNavigate: () => vi.fn(),
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const MEMBERS = [
  { id: 'm-alice', userId: 'user-me', name: 'Alice', active: true, isGuest: false },
  { id: 'm-bob', userId: 'user-bob', name: 'Bob', active: true, isGuest: false },
]
const shares = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
}

function renderBillView() {
  const user = { id: 'user-me', email: 'alice@example.com' }
  return render(
    <CurrencyProvider>
      <AuthContext.Provider value={{ session: { user }, user, displayName: 'Alice', setDisplayName: vi.fn() }}>
        <BillView />
      </AuthContext.Provider>
    </CurrencyProvider>
  )
}

beforeEach(() => {
  clearAllLruCaches()
  setOnline(true)
  db.group = { id: 'group-1', name: 'Trip', is_personal: false }
  db.bill = {
    id: 'bill-1',
    group_id: 'group-1',
    title: 'Dinner',
    note: null,
    paid_by: 'm-alice',
    default_buyer_ids: ['m-alice', 'm-bob'],
    category_id: null,
    created_at: '2026-12-01T12:00:00Z',
  }
  db.billPayers = []
  db.items = [
    { id: 'i-1', name: 'Pasta', unit_price: 12, quantity: 1, total_price: 12, category_id: null, item_shares: shares('m-alice', 'm-bob') },
    { id: 'i-2', name: 'Wine', unit_price: 18, quantity: 1, total_price: 18, category_id: null, item_shares: shares('m-alice', 'm-bob') },
  ]
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
})

afterEach(() => {
  cleanup()
  clearAllLruCaches()
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
})

describe("BillView — Everyone's part visibility (black-box)", () => {
  it('shows Everyone’s part folded for a shared bill with two or more items', async () => {
    renderBillView()
    const toggle = await screen.findByRole('button', { name: "Everyone's part" })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it("hides Everyone's part for a one-item bill", async () => {
    db.items = [db.items[0]]
    renderBillView()
    await screen.findByText('Dinner')
    expect(screen.queryByRole('button', { name: "Everyone's part" })).toBeNull()
  })

  it("hides Everyone's part in the Personal space even with multiple items", async () => {
    db.group = { id: 'group-1', name: 'Personal', is_personal: true }
    renderBillView()
    await screen.findByText('Dinner')
    expect(screen.queryByRole('button', { name: "Everyone's part" })).toBeNull()
  })

  it("shows Everyone's part offline for a cached 2-item shared bill", async () => {
    setOnline(false)
    billViewCache.set('group-1:bill-1', {
      bill: db.bill,
      group: db.group,
      isPersonal: false,
      allMembers: MEMBERS,
      categories: [],
      items: db.items,
      billPayers: [],
    })
    renderBillView()
    const toggle = await screen.findByRole('button', { name: "Everyone's part" })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })
})
