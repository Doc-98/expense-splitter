import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BillView from './BillView'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { billViewCache } from '../lib/billViewCache'
import { clearAllLruCaches } from '../lib/lruCache'
import { clearQueue } from '../lib/receiptQueue'
import { printedKey, shopKey } from '../lib/itemNames'

const { writes, db, mockFetchAllGroupMembers, mockSaveRenames, mockItemUpdateHook } = vi.hoisted(() => ({
  writes: [],
  db: {},
  mockFetchAllGroupMembers: vi.fn(),
  mockSaveRenames: vi.fn(),
  mockItemUpdateHook: { fn: null },
}))

function apply({ table, op, payload, filters }) {
  const matches = (row) =>
    filters.every(([kind, col, val]) => (kind === 'eq' ? row[col] === val : row[col] !== val))
  if (table === 'items' && op === 'update') {
    if (mockItemUpdateHook.fn) return mockItemUpdateHook.fn({ payload, filters })
    for (const item of db.items) {
      if (matches(item)) Object.assign(item, payload)
    }
  }
  return { data: db.items.filter(matches), error: null }
}

function query(table) {
  const q = { table, op: 'select', payload: null, filters: [] }
  const result = () => {
    if (q.op !== 'select') {
      writes.push({ table: q.table, op: q.op, payload: q.payload, filters: q.filters })
      const applied = apply(q)
      if (applied && 'error' in applied) return applied
      return { data: null, error: null }
    }
    if (table === 'bills') return { data: db.bill, error: null }
    if (table === 'groups') return { data: { is_personal: db.isPersonal }, error: null }
    if (table === 'items') return { data: structuredClone(db.items), error: null }
    return { data: [], error: null }
  }
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: (col, val) => (q.filters.push(['eq', col, val]), chain),
    neq: (col, val) => (q.filters.push(['neq', col, val]), chain),
    single: () => chain,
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
      rpc: () => Promise.resolve({ data: null, error: null }),
      channel: () => channel,
      removeChannel: () => {},
    },
  }
})
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-alice' } }) }))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/readReceipt', () => ({ readReceipt: () => new Promise(() => {}) }))
vi.mock('../lib/categories', () => ({ fetchCategories: async () => [] }))
vi.mock('../components/ScanReceiptButton', () => ({ default: () => null }))
vi.mock('../components/PrintableRecap', () => ({ PrintableBillRecap: () => null }))
vi.mock('../lib/itemRenames', async (original) => ({
  ...(await original()),
  saveRenames: mockSaveRenames,
}))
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
  { id: 'm-alice', userId: 'user-alice', name: 'Alice', active: true, isGuest: false },
  { id: 'm-bob', name: 'Bob', active: true, isGuest: false },
]
const shares = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))

function makeItem(overrides = {}) {
  return {
    id: 'item-1',
    name: 'Pomodori ciliegini',
    printed_name: 'POMOD. CILIEG.',
    name_suggested: true,
    unit_price: '2.50',
    quantity: '1',
    total_price: '2.50',
    category_id: null,
    item_shares: shares('m-alice', 'm-bob'),
    ...overrides,
  }
}

beforeEach(() => {
  writes.length = 0
  mockItemUpdateHook.fn = null
  mockSaveRenames.mockReset().mockResolvedValue()
  clearQueue()
  clearAllLruCaches()
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  mockFetchAllGroupMembers.mockResolvedValue(MEMBERS)
  db.isPersonal = false
  db.bill = {
    id: 'bill-1',
    title: 'Lidl 12/12',
    note: '',
    paid_by: 'm-alice',
    category_id: null,
    default_buyer_ids: null,
    created_at: '2026-12-20T10:00:00Z',
    bill_payers: [],
  }
  db.items = [makeItem()]
})

afterEach(() => {
  vi.restoreAllMocks()
  clearAllLruCaches()
})

const renderBill = () =>
  render(
    <CurrencyProvider>
      <BillView />
    </CurrencyProvider>
  )

describe('BillView — suggested item names (brief 19–24)', () => {
  it('shows a single-item bill as a row (not plain amount) while its name is unchecked (brief 24)', async () => {
    renderBill()
    expect(await screen.findByText('1 name suggested')).toBeInTheDocument()
    expect(screen.getByText('Suggested name')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Check' })).toBeInTheDocument()
  })

  it('keeps a suggested name from the row on a multi-item bill, removes mark, shows "Use the printed name", and remembers it (brief 19–21)', async () => {
    db.items = [
      makeItem(),
      makeItem({ id: 'item-2', name: 'Pane', printed_name: null, name_suggested: false, total_price: '1.50', unit_price: '1.50' }),
    ]
    const user = userEvent.setup()
    renderBill()
    await screen.findByText('1 name suggested')

    await user.click(screen.getByText('Pomodori ciliegini', { selector: '.item-name' }))
    expect(screen.getByText('On the receipt')).toBeInTheDocument()
    expect(screen.getByText('POMOD. CILIEG.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Keep name: Pomodori ciliegini' }))
    await waitFor(() => {
      expect(writes).toContainEqual(
        expect.objectContaining({
          table: 'items',
          op: 'update',
          payload: expect.objectContaining({ name_suggested: false }),
        })
      )
    })
    expect(screen.queryByText('1 name suggested')).toBeNull()
    expect(screen.getByRole('button', { name: /Use the printed name/ })).toBeInTheDocument()

    const renameWrite = writes.find((w) => w.table === 'item_renames')
    expect(mockSaveRenames.mock.calls.length > 0 || Boolean(renameWrite)).toBe(true)
    if (renameWrite) {
      expect(renameWrite.payload).toContainEqual(
        expect.objectContaining({
          group_id: 'group-1',
          printed_key: printedKey('POMOD. CILIEG.'),
          shop: shopKey('Lidl 12/12'),
          name: 'Pomodori ciliegini',
        })
      )
    }
  })

  it('returns a single-item bill to plain amount after its suggested name is checked (brief 24)', async () => {
    const user = userEvent.setup()
    renderBill()
    await screen.findByText('1 name suggested')
    await user.click(screen.getByText('Pomodori ciliegini', { selector: '.item-name' }))
    await user.click(screen.getByRole('button', { name: 'Keep name: Pomodori ciliegini' }))
    expect(await screen.findByRole('button', { name: 'Bill amount' })).toBeInTheDocument()
    expect(screen.queryByText('1 name suggested')).toBeNull()
  })

  it('typing a new name clears the suggested mark (brief 20)', async () => {
    db.items = [
      makeItem(),
      makeItem({ id: 'item-2', name: 'Pane', printed_name: null, name_suggested: false, total_price: '1.50', unit_price: '1.50' }),
    ]
    const user = userEvent.setup()
    renderBill()
    await screen.findByText('1 name suggested')
    const row = within(screen.getByText('Pomodori ciliegini', { selector: '.item-name' }).closest('.item-row'))
    await user.click(screen.getByText('Pomodori ciliegini', { selector: '.item-name' }))
    await user.click(row.getByRole('button', { name: 'Rename Pomodori ciliegini' }))
    await user.clear(row.getByRole('textbox'))
    await user.type(row.getByRole('textbox'), 'Cherry tomatoes{Enter}')
    await waitFor(() => expect(screen.queryByText('1 name suggested')).toBeNull())
    expect(writes).toContainEqual(
      expect.objectContaining({
        table: 'items',
        op: 'update',
        payload: expect.objectContaining({ name: 'Cherry tomatoes', name_suggested: false }),
      })
    )
  })

  it('does not learn when someone else renamed the item meanwhile (brief 19)', async () => {
    mockItemUpdateHook.fn = () => ({ data: [], error: null })
    const user = userEvent.setup()
    renderBill()
    await screen.findByText('1 name suggested')
    await user.click(screen.getByText('Pomodori ciliegini', { selector: '.item-name' }))
    await user.click(screen.getByRole('button', { name: 'Keep name: Pomodori ciliegini' }))
    await waitFor(() => expect(writes.some((w) => w.table === 'items' && w.op === 'update')).toBe(true))
    expect(mockSaveRenames).not.toHaveBeenCalled()
    expect(writes.filter((w) => w.table === 'item_renames')).toEqual([])
  })

  it('uses the printed name from Check sheet and hides "On the receipt" once they match (brief 21–22)', async () => {
    db.items = [
      makeItem({ id: 'item-1', name: 'Pomodori ciliegini', printed_name: 'POMOD. CILIEG.', name_suggested: true }),
      makeItem({ id: 'item-2', name: 'Latte intero', printed_name: 'LAT. INT.', name_suggested: true }),
    ]
    const user = userEvent.setup()
    renderBill()
    await screen.findByText('2 names suggested')

    await user.click(screen.getByRole('button', { name: 'Check' }))
    const sheet = screen.getByRole('dialog', { name: 'Check the names' })
    await user.click(within(sheet).getByRole('button', { name: 'Use all printed' }))

    await waitFor(() => expect(screen.queryByText(/suggested/)).toBeNull())
    expect(screen.queryByText('On the receipt')).toBeNull()
    expect(screen.queryByRole('button', { name: /Use the printed name/ })).toBeNull()
  })

  it('does not learn anything when saving a name fails (brief 19)', async () => {
    mockItemUpdateHook.fn = () => ({ data: null, error: { message: 'update failed' } })
    const user = userEvent.setup()
    renderBill()
    await screen.findByText('1 name suggested')

    await user.click(screen.getByText('Pomodori ciliegini', { selector: '.item-name' }))
    await user.click(screen.getByRole('button', { name: 'Keep name: Pomodori ciliegini' }))

    await waitFor(() => expect(writes.some((w) => w.table === 'items' && w.op === 'update')).toBe(true))
    expect(mockSaveRenames).not.toHaveBeenCalled()
    expect(writes.filter((w) => w.table === 'item_renames')).toEqual([])
  })

  it('never shows a mark or "On the receipt" for a hand-typed item', async () => {
    db.items = [
      makeItem({ id: 'item-1', name: 'Pizza', printed_name: null, name_suggested: false }),
      makeItem({ id: 'item-2', name: 'Wine', printed_name: null, name_suggested: false }),
    ]
    const user = userEvent.setup()
    renderBill()
    await screen.findByText('Pizza', { selector: '.item-name' })
    expect(screen.queryByLabelText('Suggested name')).toBeNull()
    await user.click(screen.getByText('Pizza', { selector: '.item-name' }))
    expect(screen.queryByText('On the receipt')).toBeNull()
  })

  it('disables name buttons when offline (edge case)', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    billViewCache.set('group-1:bill-1', {
      group: { is_personal: false },
      bill: db.bill,
      billPayers: [],
      allMembers: MEMBERS,
      categories: [],
      items: [makeItem()],
    })
    renderBill()
    const check = await screen.findByRole('button', { name: 'Check' })
    expect(check).toBeDisabled()
  })
})
