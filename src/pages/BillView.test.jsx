import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BillView from './BillView'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { billViewCache } from '../lib/billViewCache'
import { clearAllLruCaches } from '../lib/lruCache'
import { clearQueue, settleReceipt, startQueue } from '../lib/receiptQueue'

// Who splits a one-item bill: set right on the amount card, no detour
// through "Add another item" — and that item's split carries over as the
// next item's default once the bill is itemized.
const { writes, rpcCalls, db, mockFetchAllGroupMembers } = vi.hoisted(() => ({
  writes: [],
  rpcCalls: [],
  db: {},
  mockFetchAllGroupMembers: vi.fn(),
}))

// Writes land in `db`, so the reload that follows a write sees them.
function apply({ table, op, payload, filters }) {
  const matches = (row) =>
    filters.every(([kind, col, val]) => (kind === 'eq' ? row[col] === val : row[col] !== val))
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

// A small stand-in for supabase-js's query builder: records every write
// (table, operation, payload, filters) and answers reads from `db`.
function query(table) {
  const q = { table, op: 'select', payload: null, filters: [] }
  const result = () => {
    if (q.op !== 'select') {
      writes.push({ table: q.table, op: q.op, payload: q.payload, filters: q.filters })
      const added = structuredClone(apply(q) ?? null)
      return { data: q.single ? (added?.[0] ?? null) : added, error: null }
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
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-alice' } }) }))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/readReceipt', () => ({ readReceipt: () => new Promise(() => {}) }))
vi.mock('../lib/categories', () => ({ fetchCategories: async () => [] }))
vi.mock('../components/ScanReceiptButton', () => ({
  default: ({ onScanned }) => (
    <button type="button" onClick={() => onScanned([{ name: 'Milk', unit_price: 4, quantity: 1, total_price: 4 }], db.scanTotal)}>
      Fake scan
    </button>
  ),
}))
vi.mock('../components/PrintableRecap', () => ({ PrintableBillRecap: () => null }))
const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() })) // the same one on every render, as the real one is
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1', billId: db.bill.id }),
  useNavigate: () => navigate,
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const MEMBERS = [
  { id: 'm-alice', userId: 'user-alice', name: 'Alice', active: true, isGuest: false },
  { id: 'm-bob', name: 'Bob', active: true, isGuest: false },
  { id: 'm-carl', name: 'Carl', active: true, isGuest: false },
]
const shares = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))

beforeEach(() => {
  writes.length = 0
  rpcCalls.length = 0
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  mockFetchAllGroupMembers.mockResolvedValue(MEMBERS)
  db.isPersonal = false
  db.bill = {
    id: 'bill-1',
    title: 'Dinner',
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
      name: 'Dinner',
      unit_price: '30.00',
      quantity: '1',
      total_price: '30.00',
      category_id: null,
      item_shares: shares('m-alice', 'm-bob', 'm-carl'),
    },
  ]
})

async function renderBill() {
  const user = userEvent.setup({ delay: null })
  render(
    <CurrencyProvider>
      <BillView />
    </CurrencyProvider>
  )
  const card = await waitFor(() => {
    const el = document.querySelector('.amount-card')
    if (!el || !within(el).queryByRole('button', { name: 'Bob' })) throw new Error('not loaded')
    return el
  })
  return { user, card: within(card) }
}

const pressed = (button) => button.getAttribute('aria-pressed') === 'true'

describe('a bill saved from several receipts', () => {
  afterEach(clearQueue)

  it('shows the receipts and the way back, with its total up to date', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:photo')
    URL.revokeObjectURL = vi.fn()
    startQueue({
      path: '/groups/group-1/bills/new',
      userId: 'user-alice',
      serviceId: 'spatial',
      carry: {},
      receipts: ['a', 'b'].map((id) => ({ id, file: new File(['x'], `${id}.jpg`, { type: 'image/jpeg' }) })),
    })
    settleReceipt('a', 'saved', { id: 'bill-1', groupId: 'group-1', title: 'Dinner', total: 12, currency: 'EUR' })
    await renderBill()
    expect(screen.getByRole('button', { name: 'Back to receipt 2' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Receipt 1, Dinner, saved, €30.00' })).toBeInTheDocument()
  })
})

describe("scanning onto a bill, against the receipt's own total", () => {
  let rerender
  const scanOnto = async (receiptTotal) => {
    db.scanTotal = receiptTotal
    db.items.push({ ...db.items[0], id: 'item-2', name: 'Wine', total_price: '8.00', item_shares: [] })
    const user = userEvent.setup({ delay: null })
    const page = () => (
      <CurrencyProvider>
        <BillView />
      </CurrencyProvider>
    )
    const view = render(page())
    rerender = () => view.rerender(page())
    // Not before the bill is there as it is now: a saved copy of it shows first.
    await screen.findByRole('button', { name: /^Wine/ })
    await user.click(await screen.findByRole('button', { name: 'Fake scan' }))
    await screen.findByRole('button', { name: /^Milk/ })
    return user
  }

  it("says what's missing, leaving out what was on the bill before, until it's added", async () => {
    const user = await scanOnto(6)
    expect(await screen.findByText(/items add up to/)).toHaveTextContent('The items add up to €4.00, but the receipt says €6.00.')
    await user.type(screen.getByPlaceholderText('Item'), 'Eggs')
    await user.type(screen.getByPlaceholderText('Price'), '2')
    await user.click(screen.getByRole('button', { name: 'Add item' }))
    await waitFor(() => expect(screen.queryByText(/items add up to/)).toBeNull())
  })

  it("doesn't say it about the next bill, opened from the row of receipts", async () => {
    await scanOnto(6)
    expect(await screen.findByText(/items add up to/)).toBeInTheDocument()
    db.bill = { ...db.bill, id: 'bill-2', title: 'Shop' }
    db.items = ['Bread', 'Eggs'].map((name) => ({ ...db.items[0], id: name, name }))
    rerender()
    expect(await screen.findByRole('button', { name: /^Eggs/ })).toBeInTheDocument()
    expect(screen.queryByText(/items add up to/)).toBeNull()
  })

  it('says nothing when it adds up', async () => {
    await scanOnto(4)
    expect(screen.queryByText(/items add up to/)).toBeNull()
  })
})

describe('names an AI suggested', () => {
  const show = () => {
    render(
      <CurrencyProvider>
        <BillView />
      </CurrencyProvider>
    )
    return userEvent.setup({ delay: null })
  }
  beforeEach(() => {
    Object.assign(db.items[0], { name: 'Pomodori ciliegini', printed_name: 'POMOD. CILIEG.', name_suggested: true })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    clearAllLruCaches()
  })

  it('shows the only item as a row until its name is checked', async () => {
    const user = show()
    expect(await screen.findByText('1 name suggested')).toBeInTheDocument()
    expect(screen.getByText('Suggested name')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep name: Pomodori ciliegini' }))
    expect(await screen.findByRole('button', { name: 'Bill amount' })).toBeInTheDocument()
    expect(db.items[0]).toMatchObject({ name: 'Pomodori ciliegini', name_suggested: false })
  })

  it('takes a typed name as decided, and offers the printed one back', async () => {
    db.items.push({ ...db.items[0], id: 'item-2', name: 'Wine', printed_name: null, name_suggested: false })
    const user = show()
    await user.click(await screen.findByRole('button', { name: 'Rename Pomodori ciliegini' }))
    await user.clear(screen.getByRole('textbox', { name: /Pomodori/ }))
    await user.keyboard('Pomodorini{Enter}')
    await waitFor(() => expect(db.items[0]).toMatchObject({ name: 'Pomodorini', name_suggested: false }))
    expect(await screen.findByRole('button', { name: 'Use the printed name' })).toBeInTheDocument()
    // Nothing of the kind for the one typed in.
    expect(screen.getAllByText('On the receipt')).toHaveLength(1)
  })

  it("can't be checked offline", async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    billViewCache.set('group-1:bill-1', { group: { is_personal: false }, bill: db.bill, billPayers: [], allMembers: MEMBERS, categories: [], items: db.items })
    show()
    expect(await screen.findByRole('button', { name: 'Check' })).toBeDisabled()
  })
})

describe('a one-item bill', () => {
  it('shows who splits it on the amount card, and no "Next item split with" row', async () => {
    const { card } = await renderBill()
    expect(card.getByText('Split with')).toBeInTheDocument()
    expect(['Alice', 'Bob', 'Carl'].map((n) => pressed(card.getByRole('button', { name: n })))).toEqual([true, true, true])
    expect(screen.queryByText(/Next item/)).not.toBeInTheDocument()
  })

  it('takes someone off the item with one tap', async () => {
    const { user, card } = await renderBill()
    await user.click(card.getByRole('button', { name: 'Bob' }))

    expect(pressed(card.getByRole('button', { name: 'Bob' }))).toBe(false)
    await waitFor(() =>
      expect(writes).toContainEqual({
        table: 'item_shares',
        op: 'delete',
        payload: null,
        filters: [
          ['eq', 'item_id', 'item-1'],
          ['eq', 'member_id', 'm-bob'],
        ],
      })
    )
  })

  it('makes someone the only one splitting it with a double tap', async () => {
    const { user, card } = await renderBill()
    await user.dblClick(card.getByRole('button', { name: 'Carl' }))

    expect(['Alice', 'Bob', 'Carl'].map((n) => pressed(card.getByRole('button', { name: n })))).toEqual([false, false, true])
    await waitFor(() =>
      expect(writes).toContainEqual(
        expect.objectContaining({ table: 'item_shares', op: 'upsert', payload: { item_id: 'item-1', member_id: 'm-carl', shares: 1 } })
      )
    )
  })

  it('warns when no one is left splitting it', async () => {
    db.items[0].item_shares = []
    render(
      <CurrencyProvider>
        <BillView />
      </CurrencyProvider>
    )
    expect(await screen.findByText(/No one's assigned yet/)).toBeInTheDocument()
  })
})

describe('"Add another item"', () => {
  it("starts the next item's default from whoever splits the first", async () => {
    db.items[0].item_shares = shares('m-alice', 'm-carl')
    const { user } = await renderBill()
    await user.click(screen.getByRole('button', { name: /Add another item/ }))

    expect(writes).toContainEqual({
      table: 'bills',
      op: 'update',
      payload: { default_buyer_ids: ['m-alice', 'm-carl'] },
      filters: [['eq', 'id', 'bill-1']],
    })
    const row = within(screen.getByText(/Next item/).closest('.detail-row'))
    expect(['Alice', 'Bob', 'Carl'].map((n) => pressed(row.getByRole('button', { name: n })))).toEqual([true, false, true])
  })

  it("doesn't save anything when the default already matches", async () => {
    const { user } = await renderBill()
    await user.click(screen.getByRole('button', { name: /Add another item/ }))

    expect(screen.getByText(/Next item/)).toBeInTheDocument()
    expect(writes.filter((w) => w.table === 'bills')).toEqual([])
  })

  it("keeps the default when the first item has no one on it", async () => {
    db.items[0].item_shares = []
    db.bill.default_buyer_ids = ['m-bob']
    const { user } = await renderBill()
    await user.click(screen.getByRole('button', { name: /Add another item/ }))

    expect(writes.filter((w) => w.table === 'bills')).toEqual([])
    const row = within(screen.getByText(/Next item/).closest('.detail-row'))
    expect(pressed(row.getByRole('button', { name: 'Bob' }))).toBe(true)
  })
})

describe('changing payers', () => {
  it('switches single payer atomically via set_bill_payers RPC', async () => {
    const { user } = await renderBill()
    const paidByRow = screen.getByText('Paid by').closest('.detail-row')
    const select = within(paidByRow).getByRole('combobox')
    await user.selectOptions(select, 'm-bob')

    await waitFor(() =>
      expect(rpcCalls).toContainEqual({
        fn: 'set_bill_payers',
        args: { target_bill_id: 'bill-1', single_paid_by: 'm-bob', payers: [] },
      })
    )
    expect(writes.filter((w) => w.table === 'bill_payers')).toEqual([])
  })
})

describe('"Everyone\'s part"', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    clearAllLruCaches()
  })

  const secondItem = () => ({ ...db.items[0], id: 'item-2', name: 'Wine', total_price: '12.00', item_shares: shares('m-bob') })
  const renderPage = () =>
    render(
      <CurrencyProvider>
        <BillView />
      </CurrencyProvider>
    )
  const part = () => screen.queryByRole('button', { name: "Everyone's part" })

  it('is there from two items up, with you as "You"', async () => {
    db.items.push(secondItem())
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: "Everyone's part" }))
    expect(screen.getByRole('button', { name: /^You Share €10.00 lent €32.00 paid €42.00$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Bob Share €22.00 borrowed €22.00 paid nothing$/ })).toBeInTheDocument()
  })

  it("isn't there for a one-item bill, even while adding a second item", async () => {
    const { user } = await renderBill()
    expect(part()).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add another item' }))
    expect(part()).not.toBeInTheDocument()
  })

  it("isn't there in the Personal space", async () => {
    db.isPersonal = true
    db.items.push(secondItem())
    renderPage()
    await screen.findAllByText('Wine')
    expect(part()).not.toBeInTheDocument()
  })

  it('is there offline, for a bill saved on this device', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    billViewCache.set('group-1:bill-1', {
      group: { is_personal: false },
      bill: db.bill,
      billPayers: [],
      allMembers: MEMBERS,
      categories: [],
      items: [...db.items, secondItem()],
    })
    renderPage()
    expect(await screen.findByRole('button', { name: "Everyone's part" })).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('items that arrive before the bill', () => {
  it("can be seen but not touched until it's here", async () => {
    let membersArrive
    mockFetchAllGroupMembers.mockReturnValue(new Promise((resolve) => (membersArrive = () => resolve(MEMBERS))))
    db.items.push({ ...db.items[0], id: 'item-2', name: 'Wine', name_suggested: true, printed_name: 'WN RD' })
    render(
      <CurrencyProvider>
        <BillView />
      </CurrencyProvider>
    )
    const check = await screen.findByText('Check') // the names an AI suggested
    expect(check.closest('.bill-held[inert]')).not.toBeNull()
    const rows = [...document.querySelectorAll('.item-row')]
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row.closest('.bill-held[inert]')).not.toBeNull()
    membersArrive()
    await waitFor(() => expect(document.querySelector('.bill-held[inert]')).toBeNull())
    expect(document.querySelectorAll('.item-row')).toHaveLength(2)
  })
})
