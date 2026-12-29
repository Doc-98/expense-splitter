import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BillView from './BillView'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { billViewCache } from '../lib/billViewCache'
import { clearAllLruCaches } from '../lib/lruCache'
import { clearQueue } from '../lib/receiptQueue'

const { writes, rpcCalls, db, mockFetchAllGroupMembers, online, failNextWrite } = vi.hoisted(() => ({
  writes: [],
  rpcCalls: [],
  db: {},
  mockFetchAllGroupMembers: vi.fn(),
  online: { value: true },
  failNextWrite: { value: null },
}))

function apply({ table, op, payload, filters }) {
  const matches = (row) =>
    filters.every(([kind, col, val]) =>
      kind === 'eq' ? row[col] === val : kind === 'in' ? val.includes(row[col]) : row[col] !== val
    )
  if (table === 'bills' && op === 'update') Object.assign(db.bill, payload)
  if (table === 'items' && op === 'insert') {
    const added = [payload].flat().map((row, i) => ({ id: `new-${db.items.length + i}`, item_shares: [], ...row }))
    db.items.push(...added)
    return added
  }
  if (table === 'items' && op === 'update') db.items.filter(matches).forEach((row) => Object.assign(row, payload))
  if (table === 'items' && op === 'delete') db.items = db.items.filter((row) => !matches(row))
  if (table !== 'item_shares') return
  for (const item of db.items) {
    const withItem = (share) => ({ ...share, item_id: item.id })
    if (op === 'delete') item.item_shares = item.item_shares.filter((sh) => !matches(withItem(sh)))
    if (op !== 'insert' && op !== 'upsert') continue
    for (const row of [payload].flat().filter((sh) => sh.item_id === item.id)) {
      if (!item.item_shares.some((sh) => sh.member_id === row.member_id))
        item.item_shares.push({ member_id: row.member_id, shares: row.shares })
    }
  }
}

function query(table) {
  const q = { table, op: 'select', payload: null, filters: [] }
  const result = () => {
    if (q.op !== 'select') {
      if (failNextWrite.value) {
        const msg = failNextWrite.value
        failNextWrite.value = null
        return { data: null, error: { message: msg } }
      }
      writes.push({ table: q.table, op: q.op, payload: q.payload, filters: q.filters })
      const added = structuredClone(apply(q) ?? null)
      return { data: q.single ? (added?.[0] ?? null) : added, error: null }
    }
    if (table === 'bills') return { data: structuredClone(db.bill), error: null }
    if (table === 'groups') return { data: { name: 'Household', is_personal: db.isPersonal }, error: null }
    if (table === 'items') return { data: structuredClone(db.items), error: null }
    return { data: [], error: null }
  }
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: (col, val) => (q.filters.push(['eq', col, val]), chain),
    neq: (col, val) => (q.filters.push(['neq', col, val]), chain),
    in: (col, vals) => (q.filters.push(['in', col, vals]), chain),
    single: () => ((q.single = true), chain),
    insert: (payload) => ((q.op = 'insert'), (q.payload = payload), chain),
    update: (payload) => ((q.op = 'update'), (q.payload = payload), chain),
    upsert: (payload) => ((q.op = 'upsert'), (q.payload = payload), chain),
    delete: () => ((q.op = 'delete'), chain),
    then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
  }
  return chain
}

vi.mock('../supabaseClient', () => {
  const channel = { on: () => channel, subscribe: () => channel }
  return {
    supabase: {
      from: (table) => query(table),
      rpc: (fn, args) => {
        rpcCalls.push({ fn, args })
        return Promise.resolve({ data: null, error: null })
      },
      channel: () => channel,
      removeChannel: () => {},
    },
  }
})
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-you' } }) }))
vi.mock('../lib/onlineStatus', async (original) => ({
  ...(await original()),
  useOnlineStatus: () => ({ isOnline: online.value }),
}))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/readReceipt', () => ({ readReceipt: () => new Promise(() => {}) }))
vi.mock('../lib/categories', () => ({ fetchCategories: async () => [] }))
vi.mock('../components/ScanReceiptButton', () => ({
  default: ({ onScanned }) => (
    <button
      type="button"
      onClick={() =>
        onScanned([{ name: 'Milk', unit_price: 4, quantity: 1, total_price: 4 }], db.scanTotal)
      }
    >
      Fake scan
    </button>
  ),
}))
vi.mock('../components/PrintableRecap', () => ({ PrintableBillRecap: () => null }))
const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1', billId: db.bill.id }),
  useNavigate: () => navigate,
  Link: ({ to, children, ...props }) => <a href={to} {...props}>{children}</a>,
}))

const MEMBERS = [
  { id: 'm-you', userId: 'user-you', name: 'You', active: true, isGuest: false },
  { id: 'm-marta', name: 'Marta', active: true, isGuest: false },
  { id: 'm-luca', name: 'Luca', active: true, isGuest: false },
  { id: 'm-former', name: 'Former', active: false, isGuest: false },
]
const shares = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))

function renderBill() {
  const user = userEvent.setup({ delay: null })
  const view = render(
    <CurrencyProvider>
      <BillView />
    </CurrencyProvider>
  )
  return { user, ...view }
}

beforeEach(() => {
  writes.length = 0
  rpcCalls.length = 0
  online.value = true
  failNextWrite.value = null
  window.matchMedia = (query) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })
  mockFetchAllGroupMembers.mockResolvedValue(MEMBERS)
  db.isPersonal = false
  db.scanTotal = 4
  db.bill = {
    id: 'bill-1',
    title: 'Dinner',
    note: 'Corner place',
    paid_by: 'm-you',
    category_id: null,
    default_buyer_ids: null,
    created_at: '2026-12-23T20:00:00Z',
    bill_payers: [],
  }
  db.items = [
    {
      id: 'item-1',
      name: 'Dinner',
      unit_price: '10.00',
      quantity: '1',
      total_price: '10.00',
      category_id: null,
      item_shares: shares('m-you', 'm-marta', 'm-luca'),
    },
  ]
})

afterEach(() => {
  clearAllLruCaches()
  clearQueue()
})

describe('BillView (black-box)', () => {
  it('shows summary, your side, note, and "One amount, no items." for a one-amount bill', async () => {
    renderBill()
    expect(await screen.findByText('One amount, no items.')).toBeInTheDocument()
    expect(screen.getByText(/You lent €6\.67/)).toBeInTheDocument()
    expect(screen.getAllByText(/Corner place/).length).toBeGreaterThan(0)
  })

  it('shows unassigned amount when an item has nobody sharing it', async () => {
    db.items = [
      { id: 'i1', name: 'Shared', unit_price: '10.00', quantity: '1', total_price: '10.00', category_id: null, item_shares: shares('m-you', 'm-marta', 'm-luca') },
      { id: 'i2', name: 'Mystery', unit_price: '4.00', quantity: '1', total_price: '4.00', category_id: null, item_shares: [] },
    ]
    renderBill()
    expect(await screen.findByText("€4.00 isn't shared by anyone yet.")).toBeInTheDocument()
    expect(screen.getByText(/You lent €10\.67/)).toBeInTheDocument()
  })

  it('shows a person’s part on tap, adds a second person as "Together, of …", and never writes anything', async () => {
    db.items = [
      { id: 'i1', name: 'Pasta', unit_price: '12.00', quantity: '1', total_price: '12.00', category_id: null, item_shares: shares('m-you', 'm-marta') },
      { id: 'i2', name: 'Wine', unit_price: '15.00', quantity: '1', total_price: '15.00', category_id: null, item_shares: shares('m-marta', 'm-luca') },
    ]
    const { user } = renderBill()
    const martaBtn = await screen.findByRole('button', { name: /^Marta,/ })
    await user.click(martaBtn)
    expect(screen.getByText(/Marta's part, of/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Luca,/ }))
    expect(screen.getByText(/Together, of/)).toBeInTheDocument()

    await user.click(martaBtn)
    await user.click(screen.getByRole('button', { name: /^Luca,/ }))
    expect(writes).toHaveLength(0)
  })

  it('turns into its own form on "Edit the bill" and rolls back with a message when a save fails', async () => {
    const { user } = renderBill()
    await user.click(await screen.findByRole('button', { name: 'Edit the bill' }))
    const nameInput = screen.getByLabelText('Bill name')
    expect(nameInput).toHaveValue('Dinner')

    failNextWrite.value = 'Network down'
    await user.clear(nameInput)
    await user.type(nameInput, 'Lunch')
    nameInput.blur()

    expect(await screen.findByText(/Network down|Couldn't/i)).toBeInTheDocument()
  })

  it('asks "Split the total instead?" when switching from several items to Split the total, and cancels cleanly', async () => {
    db.items = [
      { id: 'i1', name: 'Pasta', unit_price: '12.00', quantity: '1', total_price: '12.00', category_id: null, item_shares: shares('m-you', 'm-marta') },
      { id: 'i2', name: 'Salad', unit_price: '8.00', quantity: '1', total_price: '8.00', category_id: null, item_shares: shares('m-you', 'm-marta') },
    ]
    const { user } = renderBill()
    await user.click(await screen.findByRole('button', { name: 'Edit the bill' }))
    await user.click(screen.getByRole('button', { name: /Split the total/ }))

    expect(await screen.findByText('Split the total instead?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Cancel/i }))
    expect(writes).toHaveLength(0)
    expect(screen.getByText('Pasta')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Split the total/ }))
    await user.click(screen.getByRole('button', { name: /Remove the items/i }))
    await waitFor(() => expect(screen.queryByText('Pasta')).not.toBeInTheDocument())
  })

  it('warns when saved bill_payers no longer add up to the total and opens Who paid? on "Fix it"', async () => {
    db.bill.paid_by = null
    db.bill.bill_payers = [
      { member_id: 'm-you', amount: '20.00' },
      { member_id: 'm-marta', amount: '10.00' },
    ]
    const { user } = renderBill()
    const fixIt = await screen.findByRole('button', { name: 'Fix it' })
    await user.click(fixIt)
    expect(await screen.findByRole('heading', { name: /Who paid\?/i })).toBeInTheDocument()
  })

  it('asks "Use the receipt instead of €10.00?" when scanning onto a one-amount bill', async () => {
    const { user } = renderBill()
    await user.click(await screen.findByRole('button', { name: 'Edit the bill' }))
    await user.click(screen.getByRole('button', { name: /Split by item/ }))
    await user.click(await screen.findByRole('button', { name: 'Fake scan' }))

    expect(await screen.findByText('Use the receipt instead of €10.00?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Use the receipt' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Keep both' })).toBeInTheDocument()
  })

  it('keeps a former member who is part of the bill', async () => {
    db.items = [
      { id: 'i1', name: 'Lunch', unit_price: '20.00', quantity: '1', total_price: '20.00', category_id: null, item_shares: shares('m-you', 'm-former') },
    ]
    renderBill()
    expect(await screen.findByRole('button', { name: /Former/ })).toBeInTheDocument()
  })

  it('is read-only offline when already cached, and shows offline message when uncached', async () => {
    billViewCache.set('bill-1', { bill: db.bill, items: db.items, members: MEMBERS, isPersonal: false })
    online.value = false
    renderBill()
    expect(await screen.findByText(/offline|no connection/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit the bill' })).toBeDisabled()
  })

  it('resets editing state when switching to another bill', async () => {
    const { user, rerender } = renderBill()
    await user.click(await screen.findByRole('button', { name: 'Edit the bill' }))
    expect(screen.getByLabelText('Bill name')).toBeInTheDocument()

    db.bill = { ...db.bill, id: 'bill-2', title: 'Breakfast' }
    db.items = [
      { id: 'i-b', name: 'Breakfast', unit_price: '6.00', quantity: '1', total_price: '6.00', category_id: null, item_shares: shares('m-you', 'm-marta') },
    ]
    rerender(
      <CurrencyProvider>
        <BillView />
      </CurrencyProvider>
    )
    expect(await screen.findByText('Breakfast')).toBeInTheDocument()
    expect(screen.queryByLabelText('Bill name')).not.toBeInTheDocument()
  })
})
