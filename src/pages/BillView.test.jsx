import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BillView from './BillView'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { billViewCache } from '../lib/billViewCache'
import { clearAllLruCaches } from '../lib/lruCache'
import { clearQueue, settleReceipt, startQueue } from '../lib/receiptQueue'

// The bill page to look at, and the form it turns into behind the pencil:
// one amount or items, who shares it, who paid, and scanning onto it.
const { writes, rpcCalls, db, mockFetchAllGroupMembers, mockRead } = vi.hoisted(() => ({
  writes: [],
  rpcCalls: [],
  db: {},
  mockFetchAllGroupMembers: vi.fn(),
  mockRead: vi.fn(),
}))

// Writes land in `db`, so the reload that follows a write sees them.
function apply({ table, op, payload, filters }) {
  const matches = (row) =>
    filters.every(([kind, col, val]) => (kind === 'in' ? val.includes(row[col]) : row[col] === val))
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

// What the database functions do to `db` (supabase/schema.sql).
const functions = {
  set_bill_payers: ({ single_paid_by, payers }) => Object.assign(db.bill, { paid_by: single_paid_by, bill_payers: payers }),
  set_items_aside({ buyer_ids }) {
    if (db.items.length < 2) return
    const sum = db.items.reduce((total, it) => total + Number(it.total_price), 0)
    const set_aside = db.items.map(({ item_shares, ...it }) => ({ ...it, shares: item_shares }))
    const item_shares = buyer_ids.map((member_id) => ({ member_id, shares: 1 }))
    db.items = [{ id: `amount-${rpcCalls.length}`, name: db.bill.title, unit_price: sum, quantity: 1, total_price: sum, category_id: null, item_shares, set_aside }]
  },
  bring_items_back({ target_item_id }) {
    const amount = db.items.find((it) => it.id === target_item_id)
    if (!amount?.set_aside) return
    const back = amount.set_aside.map(({ shares: item_shares, ...it }) => ({ ...it, id: `back-${it.id}`, item_shares }))
    db.items = [...back, ...db.items.filter((it) => it !== amount)]
  },
}

// A small stand-in for supabase-js's query builder: records every write
// (table, operation, payload, filters) and answers reads from `db`.
function query(table) {
  const q = { table, op: 'select', payload: null, filters: [] }
  const result = () => {
    // Those named in `db.fail` don't go through, once each.
    const failing = db.fail.indexOf(`${q.op} ${q.table}`)
    if (failing >= 0) {
      db.fail.splice(failing, 1)
      return { data: null, error: { message: 'Not saved' } }
    }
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
    in: (col, val) => (q.filters.push(['in', col, val]), chain),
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
        if (fn !== 'get_picking') rpcCalls.push({ fn, args })
        const error = db.fail.includes(fn) ? { message: 'Not saved' } : null
        db.fail = db.fail.filter((name) => name !== fn)
        if (!error) functions[fn]?.(args)
        return Promise.resolve({ data: fn === 'get_picking' && !error ? db.picking : null, error })
      },
      channel: () => channel,
      removeChannel: () => {},
    },
  }
})
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-alice' } }) }))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/readReceipt', () => ({ readReceipt: mockRead, serviceName: () => 'Free OCR' }))
vi.mock('../lib/categories', () => ({ fetchCategories: async () => [{ id: 'c1', name: 'Groceries', color: 'green' }] }))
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
  clearAllLruCaches()
  writes.length = 0
  rpcCalls.length = 0
  db.picking = null
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  mockFetchAllGroupMembers.mockResolvedValue(MEMBERS)
  mockRead.mockReset().mockReturnValue(new Promise(() => {}))
  db.isPersonal = false
  db.fail = []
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

const item = (id, name, price, ...ids) => ({ ...db.items[0], id, name, unit_price: price, total_price: price, item_shares: shares(...ids) })
const everyone = ['m-alice', 'm-bob', 'm-carl']

const page = () => (
  <CurrencyProvider>
    <BillView />
  </CurrencyProvider>
)
async function renderBill() {
  const user = userEvent.setup({ delay: null })
  const view = render(page())
  await waitFor(() => expect(screen.getByRole('button', { name: 'Edit the bill' })).toBeEnabled())
  return { user, rerender: () => view.rerender(page()) }
}
async function editBill() {
  const bill = await renderBill()
  await bill.user.click(screen.getByRole('button', { name: 'Edit the bill' }))
  return bill
}
// The pencil is the + now, but not for a second tap right after the first.
const openAdd = async (user) => {
  await new Promise((resolve) => setTimeout(resolve, 420))
  await user.click(screen.getByRole('button', { name: 'Add an item' }))
  return within(screen.getByRole('dialog', { name: 'New item' }))
}
const addItem = async (user, name, price) => {
  const sheet = await openAdd(user)
  await user.type(sheet.getByLabelText('Item'), name)
  await user.type(sheet.getByLabelText('Price'), price)
  await user.click(sheet.getByRole('button', { name: /^Add · / }))
  await drawerGone()
}
const scanOnto = async (user) => {
  await user.click(screen.getByRole('button', { name: 'Scan a receipt' }))
  await user.upload(screen.getByLabelText('Receipt from gallery'), new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
}
const drawerGone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const person = (name) => screen.getByRole('button', { name: new RegExp(`^${name}, `) })
const pressed = (button) => button.getAttribute('aria-pressed') === 'true'
const itemsLeft = () => db.items.map((it) => [it.name, Number(it.total_price), it.item_shares.map((sh) => sh.member_id)])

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

describe('looking at a bill', () => {
  beforeEach(() => {
    db.items = [item('item-1', 'Pasta', '30.00', ...everyone), item('item-2', 'Wine', '12.00', 'm-bob')]
  })
  afterEach(() => {
    vi.restoreAllMocks()
    clearAllLruCaches()
  })

  it('says who shares it, what each part comes to, and where you stand', async () => {
    await renderBill()
    expect(screen.getByRole('heading', { name: 'Dinner' })).toBeInTheDocument()
    expect(person('You')).toHaveAccessibleName('You, €10.00, paid')
    expect(person('Bob')).toHaveAccessibleName('Bob, €22.00')
    expect(person('Carl')).toHaveAccessibleName('Carl, €10.00')
    expect(screen.getByText('You lent €32.00')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Wine/ })).toHaveTextContent('Bob')
    expect(screen.getByRole('button', { name: /^Pasta/ })).not.toHaveTextContent('Bob')
  })

  it("shows somebody's part of everything when they're tapped, and several together", async () => {
    const { user } = await renderBill()
    await user.click(person('Bob'))
    expect(pressed(person('Bob'))).toBe(true)
    expect(screen.getByText("Bob's part, of €42.00")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Pasta/ })).toHaveTextContent('of €30.00')
    await user.click(person('Carl'))
    expect(screen.getByText('Together, of €42.00')).toBeInTheDocument()
    await user.click(person('Bob'))
    await user.click(person('Carl'))
    expect(screen.getByText('You lent €32.00')).toBeInTheDocument()
    expect(writes).toEqual([])
  })

  it('says when you are not in it, or when you owe', async () => {
    db.items = [item('item-1', 'Wine', '12.00', 'm-bob')]
    db.bill.paid_by = 'm-carl'
    const { rerender } = await renderBill()
    expect(screen.getByText('You are not involved')).toBeInTheDocument()
    db.bill = { ...db.bill, id: 'bill-2' }
    db.items = [item('item-9', 'Wine', '12.00', 'm-bob', 'm-alice')]
    rerender()
    expect(await screen.findByText('You borrowed €6.00')).toBeInTheDocument()
  })

  it('has nobody to split with in the Personal space', async () => {
    db.isPersonal = true
    const { user } = await renderBill()
    expect(screen.queryByRole('button', { name: /^You, / })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Edit the bill' }))
    expect(screen.getByRole('group', { name: 'How to enter it' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Paid by/ })).toBeNull()
  })

  it('can be read offline, not edited', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    billViewCache.set('group-1:bill-1', { group: { is_personal: false }, bill: db.bill, billPayers: [], allMembers: MEMBERS, categories: [], items: db.items })
    render(page())
    expect(await screen.findByRole('button', { name: 'Bob, €22.00' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Edit the bill' })).toBeDisabled()
  })
})

describe('while everybody is picking their own items', () => {
  const picking = (phase) => {
    const person = (id, name) => ({ id, name, avatar: null, account: true, active: true, status: 'none', unsigned: false, free: true })
    return {
      phase,
      live: phase === 'picking',
      link: null,
      bill: { title: 'Dinner', currency: 'EUR', total: 42, payers: [] },
      people: [person('m-alice', 'Alice'), person('m-bob', 'Bob')],
      items: db.items.map((it) => ({ id: it.id, name: it.name, price: 1, quantity: 1, state: 'open', picks: {}, shares: {} })),
    }
  }
  beforeEach(() => {
    db.items = [item('item-1', 'Pasta', '30.00', 'm-alice', 'm-bob'), item('item-2', 'Wine', '12.00', 'm-alice', 'm-bob')]
  })

  const start = () => screen.queryByRole('button', { name: 'Let everyone pick theirs' })

  it('can be started by two people or more on two items or more', async () => {
    await renderBill()
    expect(await screen.findByRole('button', { name: 'Let everyone pick theirs' })).toBeEnabled()
  })

  it.each([
    ['in the Personal space', () => (db.isPersonal = true)],
    ['on a single item', () => db.items.pop()],
    ['when everybody else has left the group', () => mockFetchAllGroupMembers.mockResolvedValue(MEMBERS.map((m) => ({ ...m, active: m.id === 'm-alice' })))],
  ])('can’t be started %s', async (_, arrange) => {
    arrange()
    await renderBill()
    // Time for the picking to be asked for, and the button to appear if it would.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(start()).toBeNull()
  })

  it('leaves who had what to them, but not the rest', async () => {
    db.picking = picking('picking')
    const { user } = await editBill()
    expect(await screen.findByText(/Who had what is changed by picking/)).toBeInTheDocument()
    expect(person('Bob')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Split the total' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: /^Wine/ }))
    const sheet = within(screen.getByRole('dialog'))
    expect(sheet.getByLabelText('Price')).toBeEnabled()
    expect(sheet.queryByRole('button', { name: /Bob/ })).toBeNull()
  })

  it('gives a new item to everybody who is picking', async () => {
    db.picking = picking('picking')
    const { user } = await editBill()
    await screen.findByText(/Who had what is changed by picking/)
    await addItem(user, 'Bread', '3')
    await waitFor(() => expect(itemsLeft()[2]).toEqual(['Bread', 3, ['m-alice', 'm-bob']]))
  })

  it('leaves it alone while it can’t be told, until trying again works', async () => {
    db.fail = ['get_picking']
    const { user } = await editBill()
    expect(await screen.findByText(/Couldn’t tell whether people are picking/)).toBeInTheDocument()
    expect(person('Bob')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Split the total' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(person('Bob')).toBeEnabled())
    expect(screen.queryByText(/Couldn’t tell whether/)).toBeNull()
  })

  it('can be changed by hand again once it is settled', async () => {
    db.picking = picking('settled')
    await editBill()
    await waitFor(() => expect(person('Bob')).toBeEnabled())
    expect(screen.queryByText(/Who had what is changed by picking/)).toBeNull()
  })
})

describe('scanning onto a bill', () => {
  const MILK = { name: 'Milk', unit_price: 4, quantity: 1, total_price: 4 }
  const scanned = async (receiptTotal) => {
    mockRead.mockResolvedValue({ items: [MILK], total: receiptTotal })
    db.items.push(item('item-2', 'Wine', '8.00'))
    const bill = await editBill()
    await scanOnto(bill.user)
    await screen.findByRole('button', { name: /^Milk/ })
    return bill
  }

  it("says what's missing, leaving out what was on the bill before, until it's added", async () => {
    const { user } = await scanned(6)
    expect(await screen.findByText(/items add up to/)).toHaveTextContent('The items add up to €4.00, but the receipt says €6.00.')
    await addItem(user, 'Eggs', '2')
    await waitFor(() => expect(screen.queryByText(/items add up to/)).toBeNull())
  })

  it("doesn't say it about the next bill, opened from the row of receipts", async () => {
    const { rerender } = await scanned(6)
    expect(await screen.findByText(/items add up to/)).toBeInTheDocument()
    db.bill = { ...db.bill, id: 'bill-2', title: 'Shop' }
    db.items = [item('b', 'Bread', '1.00', ...everyone), item('e', 'Eggs', '2.00', ...everyone)]
    rerender()
    expect(await screen.findByRole('button', { name: /^Eggs/ })).toBeInTheDocument()
    expect(screen.queryByText(/items add up to/)).toBeNull()
  })

  it('stays with the bill it was for when another takes its place', async () => {
    let read
    mockRead.mockReturnValue(new Promise((resolve) => (read = resolve)))
    db.items.push(item('item-2', 'Wine', '8.00'))
    const { user, rerender } = await editBill()
    await scanOnto(user)
    expect(await screen.findByText(/^Reading the receipt with Free OCR/)).toBeInTheDocument()
    db.bill = { ...db.bill, id: 'bill-2', title: 'Shop' }
    rerender()
    expect(await screen.findByRole('heading', { name: 'Shop' })).toBeInTheDocument()
    expect(screen.queryByText(/^Reading the receipt/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Edit the bill' })).toBeInTheDocument()
    read({ items: [MILK], total: 4 })
    await waitFor(() => expect(db.items.at(-1)).toMatchObject({ name: 'Milk', bill_id: 'bill-1' }))
  })

  it('says nothing when it adds up', async () => {
    await scanned(4)
    expect(screen.queryByText(/items add up to/)).toBeNull()
  })

  it.each([
    ['Use the receipt', ['Milk']],
    ['Keep both', ['Dinner', 'Milk']],
  ])('asks what to do with a single amount: %s', async (answer, names) => {
    db.items[0].item_shares = shares('m-alice', 'm-bob')
    mockRead.mockResolvedValue({ items: [MILK], total: 4 })
    const { user } = await editBill()
    await scanOnto(user)
    const sheet = await screen.findByRole('dialog', { name: 'Use the receipt instead of €30.00?' })
    expect(sheet).toHaveTextContent('It lists 1 item, €4.00 in all.')
    await user.click(within(sheet).getByRole('button', { name: answer }))
    await waitFor(() => expect(db.items.map((it) => it.name)).toEqual(names))
    // With the people the amount had.
    expect(db.items.at(-1).item_shares.map((sh) => sh.member_id)).toEqual(['m-alice', 'm-bob'])
  })

  it('asks also after going to items first, while the amount is all there is', async () => {
    mockRead.mockResolvedValue({ items: [MILK], total: 4 })
    const { user } = await editBill()
    await user.click(screen.getByRole('button', { name: 'Split by item' }))
    await scanOnto(user)
    await user.click(await screen.findByRole('button', { name: 'Use the receipt' }))
    await waitFor(() => expect(db.items.map((it) => it.name)).toEqual(['Milk']))
  })

  it.each([['upsert item_shares'], ['delete items']])('leaves the amount as it was when "%s" fails', async (step) => {
    mockRead.mockResolvedValue({ items: [MILK], total: 9 })
    const { user } = await editBill()
    await scanOnto(user)
    db.fail = [step]
    await user.click(await screen.findByRole('button', { name: 'Use the receipt' }))
    expect(await screen.findByText(/Not saved|Couldn't remove the items/)).toBeInTheDocument()
    await waitFor(() => expect(itemsLeft()).toEqual([['Dinner', 30, everyone]]))
    expect(screen.queryByText(/items add up to/)).toBeNull()
  })

  it("doesn't keep the amount's people for the next items when the receipt couldn't take its place", async () => {
    db.items[0].item_shares = shares('m-alice', 'm-carl')
    mockRead.mockResolvedValue({ items: [MILK], total: 4 })
    const { user } = await editBill()
    await scanOnto(user)
    db.fail = ['insert items']
    await user.click(await screen.findByRole('button', { name: 'Use the receipt' }))
    expect(await screen.findByText('Not saved')).toBeInTheDocument()
    expect(db.bill.default_buyer_ids).toBeNull()
    // Once one goes through, it does.
    await scanOnto(user)
    await user.click(await screen.findByRole('button', { name: 'Use the receipt' }))
    await waitFor(() => expect(db.bill.default_buyer_ids).toEqual(['m-alice', 'm-carl']))
  })

  it('says why it could not be read, leaving the bill alone', async () => {
    mockRead.mockRejectedValue(new Error('Too blurry'))
    const { user } = await editBill()
    await scanOnto(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Too blurry')
    expect(writes).toEqual([])
  })
})

describe('names an AI suggested', () => {
  const show = () => {
    render(page())
    return userEvent.setup({ delay: null })
  }
  beforeEach(() => {
    Object.assign(db.items[0], { name: 'Pomodori ciliegini', printed_name: 'POMOD. CILIEG.', name_suggested: true })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    clearAllLruCaches()
  })

  it('shows the only item on the receipt until its name is checked', async () => {
    const user = show()
    await user.click(await screen.findByRole('button', { name: 'Check' }))
    expect(screen.getByRole('button', { name: /^Pomodori ciliegini/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep name: Pomodori ciliegini' }))
    expect(await screen.findByText('One amount, no items.')).toBeInTheDocument()
    expect(db.items[0]).toMatchObject({ name: 'Pomodori ciliegini', name_suggested: false })
  })

  it('takes a typed name as decided, and offers the printed one back', async () => {
    db.items.push({ ...db.items[0], id: 'item-2', name: 'Wine', printed_name: null, name_suggested: false })
    const user = show()
    await user.click(await screen.findByRole('button', { name: /^Pomodori/ }))
    await user.clear(screen.getByLabelText('Item'))
    await user.type(screen.getByLabelText('Item'), 'Pomodorini{Enter}')
    await waitFor(() => expect(db.items[0]).toMatchObject({ name: 'Pomodorini', name_suggested: false }))
    await drawerGone()
    await user.click(await screen.findByRole('button', { name: /^Pomodorini/ }))
    const sheet = within(screen.getByRole('dialog', { name: 'Edit item' }))
    expect(sheet.getByRole('button', { name: 'Use the printed name' })).toBeInTheDocument()
    await user.click(sheet.getByRole('button', { name: 'Done' }))
    await drawerGone()
    // Nothing of the kind for the one typed in.
    await user.click(screen.getByRole('button', { name: /^Wine/ }))
    expect(screen.queryByRole('button', { name: 'Use the printed name' })).toBeNull()
  })

  it("can't be checked offline", async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    billViewCache.set('group-1:bill-1', { group: { is_personal: false }, bill: db.bill, billPayers: [], allMembers: MEMBERS, categories: [], items: db.items })
    show()
    expect(await screen.findByRole('button', { name: 'Check' })).toBeDisabled()
  })
})

describe('editing one amount', () => {
  it('turns into the form and back, with the pencil as the +', async () => {
    const { user } = await editBill()
    expect(screen.getByLabelText('Bill name')).toHaveValue('Dinner')
    expect(screen.getByLabelText('Amount')).toHaveValue('30.00')
    expect(screen.getByRole('button', { name: 'Add an item' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.getByRole('button', { name: 'Edit the bill' })).toHaveFocus()
    expect(screen.queryByLabelText('Amount')).toBeNull()
    expect(writes).toEqual([])
  })

  it('saves the name, the amount, the category and the note as each is done', async () => {
    const { user } = await editBill()
    await user.clear(screen.getByLabelText('Bill name'))
    await user.type(screen.getByLabelText('Bill name'), 'Supper{Enter}')
    await user.clear(screen.getByLabelText('Amount'))
    await user.type(screen.getByLabelText('Amount'), '45{Enter}')
    await user.click(screen.getByRole('button', { name: /^Category / }))
    await user.click(screen.getByRole('option', { name: 'Groceries' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Done' }))
    await drawerGone()
    await user.click(screen.getByRole('button', { name: /^Note / }))
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'Table 5')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Done' }))
    await drawerGone()
    await waitFor(() => expect(db.bill).toMatchObject({ title: 'Supper', category_id: 'c1', note: 'Table 5' }))
    expect(db.items[0]).toMatchObject({ total_price: 45, unit_price: 45 })
    expect(person('Bob')).toHaveAccessibleName('Bob, €15.00')
  })

  it('puts back a name or an amount left empty', async () => {
    const { user } = await editBill()
    await user.clear(screen.getByLabelText('Bill name'))
    await user.tab()
    await user.clear(screen.getByLabelText('Amount'))
    await user.tab()
    expect(screen.getByLabelText('Bill name')).toHaveValue('Dinner')
    expect(screen.getByLabelText('Amount')).toHaveValue('30.00')
    expect(writes).toEqual([])
  })

  it('puts back what could not be saved, also in the field', async () => {
    const { user } = await editBill()
    db.fail = ['update bills', 'update items', 'set_bill_payers']
    await user.clear(screen.getByLabelText('Bill name'))
    await user.type(screen.getByLabelText('Bill name'), 'Supper{Enter}')
    expect(await screen.findByText('Not saved')).toBeInTheDocument()
    expect(screen.getByLabelText('Bill name')).toHaveValue('Dinner')
    await user.clear(screen.getByLabelText('Amount'))
    await user.type(screen.getByLabelText('Amount'), '45{Enter}')
    await waitFor(() => expect(screen.getByLabelText('Amount')).toHaveValue('30.00'))
    await user.click(screen.getByRole('button', { name: /^Paid by / }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Bob' }))
    await drawerGone()
    await waitFor(() => expect(person('You')).toHaveAccessibleName('You, €10.00, paid'))
  })

  it('shows what somebody else changed meanwhile when a change fails', async () => {
    const { user } = await editBill()
    db.fail = ['update bills']
    db.bill = { ...db.bill, title: 'Dinner at Bob’s', paid_by: 'm-bob' }
    await user.clear(screen.getByLabelText('Bill name'))
    await user.type(screen.getByLabelText('Bill name'), 'Supper{Enter}')
    await waitFor(() => expect(screen.getByLabelText('Bill name')).toHaveValue('Dinner at Bob’s'))
    expect(screen.getByText('Not saved')).toBeInTheDocument()
    expect(person('Bob')).toHaveAccessibleName('Bob, €10.00, paid')
  })

  it('keeps the last of two quick changes when only the first one fails', async () => {
    const { user } = await editBill()
    db.fail = ['update bills']
    const field = screen.getByLabelText('Bill name')
    await user.clear(field)
    await user.type(field, 'Supper{Enter}')
    await user.clear(field)
    await user.type(field, 'Lunch{Enter}')
    await waitFor(() => expect(db.bill.title).toBe('Lunch'))
    expect(field).toHaveValue('Lunch')
  })

  it('takes someone off with one tap, and brings them back with another', async () => {
    const { user } = await editBill()
    await user.click(person('Bob'))
    expect(person('Bob')).toHaveAccessibleName('Bob, not sharing it')
    expect(person('Carl')).toHaveAccessibleName('Carl, €15.00')
    await waitFor(() => expect(itemsLeft()).toEqual([['Dinner', 30, ['m-alice', 'm-carl']]]))
    await user.click(person('Bob'))
    await waitFor(() => expect(itemsLeft()[0][2]).toContain('m-bob'))
    expect(writes.filter((w) => w.table === 'bills')).toEqual([])
  })

  it("says so when no one's left sharing it", async () => {
    db.items[0].item_shares = []
    await renderBill()
    expect(screen.getByText("€30.00 isn't shared by anyone yet.")).toBeInTheDocument()
  })
})

describe('one amount into items, and back', () => {
  it('keeps the amount as the first item, and its people for the next', async () => {
    db.items[0].item_shares = shares('m-alice', 'm-carl')
    const { user } = await editBill()
    await user.click(screen.getByRole('button', { name: 'Split by item' }))
    expect(screen.getByRole('button', { name: /^Dinner/ })).toBeInTheDocument()
    const sheet = await openAdd(user)
    expect(['You', 'Bob', 'Carl'].map((n) => pressed(sheet.getByRole('button', { name: new RegExp(`^${n}\\b`) })))).toEqual([true, false, true])
    await user.type(sheet.getByLabelText('Item'), 'Wine')
    await user.type(sheet.getByLabelText('Price'), '8{Enter}')
    await waitFor(() =>
      expect(itemsLeft()).toEqual([
        ['Dinner', 30, ['m-alice', 'm-carl']],
        ['Wine', 8, ['m-alice', 'm-carl']],
      ])
    )
    expect(db.bill.default_buyer_ids).toEqual(['m-alice', 'm-carl'])
  })

  it('leaves the bill\'s own choice alone when everyone shares the first', async () => {
    const { user } = await editBill()
    await addItem(user, 'Wine', '8')
    await waitFor(() => expect(db.items).toHaveLength(2))
    expect(writes.filter((w) => w.table === 'bills')).toEqual([])
  })

  it("doesn't go back to an earlier choice of people once everyone shares the first", async () => {
    db.bill.default_buyer_ids = ['m-alice']
    const { user } = await editBill()
    await addItem(user, 'Wine', '8')
    await waitFor(() => expect(itemsLeft()[1]).toEqual(['Wine', 8, everyone]))
    expect(db.bill.default_buyer_ids).toBeNull()
  })

  it('keeps the items when they couldn’t be set aside', async () => {
    db.items = [item('item-1', 'Pasta', '30.00', 'm-alice'), item('item-2', 'Wine', '12.00', 'm-bob')]
    const { user } = await editBill()
    db.fail = ['set_items_aside']
    await user.click(screen.getByRole('button', { name: 'Split the total' }))
    expect(await screen.findByText('Not saved')).toBeInTheDocument()
    expect(itemsLeft()).toEqual([
      ['Pasta', 30, ['m-alice']],
      ['Wine', 12, ['m-bob']],
    ])
    expect(screen.getByRole('button', { name: 'Split by item' })).toHaveAttribute('aria-pressed', 'true')
  })

  it("doesn't keep the first item's people when the next one couldn't be added", async () => {
    db.items[0].item_shares = shares('m-alice', 'm-carl')
    const { user } = await editBill()
    db.fail = ['insert items']
    await addItem(user, 'Wine', '8')
    expect(await screen.findByText('Not saved')).toBeInTheDocument()
    expect(writes).toEqual([])
  })

  describe('going from items to one amount and back', () => {
    const inTotal = () => screen.findByLabelText('Amount')
    const toTotal = async (user) => {
      await user.click(screen.getByRole('button', { name: 'Split the total' }))
      await inTotal()
    }
    const before = [
      ['Pasta', 30, ['m-alice']],
      ['Wine', 12, ['m-bob']],
    ]
    beforeEach(() => {
      db.items = [item('item-1', 'Pasta', '30.00', 'm-alice'), item('item-2', 'Wine', '12.00', 'm-bob')]
      db.items[1].category_id = 'c1'
    })

    it('keeps the items aside, and brings them back as they were', async () => {
      const { user } = await editBill()
      await toTotal(user)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(itemsLeft()).toEqual([['Dinner', 42, ['m-alice', 'm-bob']]])
      expect(await inTotal()).toHaveValue('42.00')
      expect(screen.getByText('One amount, 2 items kept aside')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Split by item' }))
      expect(await screen.findByRole('button', { name: /^Wine/ })).toBeInTheDocument()
      expect(itemsLeft()).toEqual(before)
      expect(db.items[1].category_id).toBe('c1')
      // The same amount as before: nothing to remind anybody of.
      expect(screen.queryByText(/you typed/)).toBeNull()
    })

    it('says how far they are from an amount changed meanwhile', async () => {
      const { user } = await editBill()
      await toTotal(user)
      await user.clear(await inTotal())
      await user.type(await inTotal(), '50')
      await user.click(screen.getByRole('button', { name: 'Split by item' }))
      expect(await screen.findByText('€8.00 of the €50.00 you typed is still to add.')).toBeInTheDocument()
      expect(itemsLeft()).toEqual(before)
    })

    it('says so when only looking at it, on a bill opened later', async () => {
      functions.set_items_aside({ buyer_ids: everyone })
      const { user } = await renderBill()
      expect(await screen.findByText('One amount. Its 2 items are kept aside.')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Edit the bill' }))
      await user.click(screen.getByRole('button', { name: 'Split by item' }))
      await waitFor(() => expect(itemsLeft()).toEqual(before))
    })

    it('stays one amount when they couldn’t be brought back', async () => {
      const { user } = await editBill()
      await toTotal(user)
      db.fail = ['bring_items_back']
      await user.click(screen.getByRole('button', { name: 'Split by item' }))
      expect(await screen.findByText('Not saved')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Split the total' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByText('One amount, 2 items kept aside')).toBeInTheDocument()
      // And again, now that it works.
      await user.click(screen.getByRole('button', { name: 'Split by item' }))
      await waitFor(() => expect(itemsLeft()).toEqual(before))
      await waitFor(() => expect(screen.queryByText('Not saved')).toBeNull())
    })

    it('adds a new item to those set aside, not to the amount', async () => {
      const { user } = await editBill()
      await toTotal(user)
      await addItem(user, 'Milk', '4')
      await waitFor(() => expect(itemsLeft()).toEqual([...before, ['Milk', 4, everyone]]))
    })

    it.each([[true], [false]])('adds to items somebody else set aside a moment ago, or not at all (they come back: %s)', async (works) => {
      const { user } = await editBill()
      const sheet = await openAdd(user)
      await user.type(sheet.getByLabelText('Item'), 'Milk')
      await user.type(sheet.getByLabelText('Price'), '4')
      functions.set_items_aside({ buyer_ids: ['m-bob'] })
      if (!works) db.fail = ['bring_items_back']
      await user.click(sheet.getByRole('button', { name: /^Add · / }))
      if (works) return waitFor(() => expect(itemsLeft()).toEqual([...before, ['Milk', 4, everyone]]))
      expect(await screen.findByText('Not saved')).toBeInTheDocument()
      expect(itemsLeft()).toEqual([['Dinner', 42, ['m-bob']]])
    })

    it("doesn't get stuck when the items can't be loaded after switching", async () => {
      const { user } = await editBill()
      db.fail = ['select items']
      await user.click(screen.getByRole('button', { name: 'Split the total' }))
      expect(await screen.findByText('Not saved')).toBeInTheDocument()
      await toTotal(user)
      expect(itemsLeft()).toEqual([['Dinner', 42, ['m-alice', 'm-bob']]])
      expect(db.items[0].set_aside).toHaveLength(2)
    })

    it('still says what amount was typed when the receipt to add to them fails', async () => {
      mockRead.mockResolvedValue({ items: [{ name: 'Milk', unit_price: 4, quantity: 1, total_price: 4 }], total: 4 })
      const { user } = await editBill()
      await toTotal(user)
      await user.clear(await inTotal())
      await user.type(await inTotal(), '50{Enter}')
      await waitFor(() => expect(db.items[0].total_price).toBe(50))
      await scanOnto(user)
      db.fail = ['insert items']
      await user.click(await screen.findByRole('button', { name: 'Keep both' }))
      expect(await screen.findByText('€8.00 of the €50.00 you typed is still to add.')).toBeInTheDocument()
      expect(itemsLeft()).toEqual(before)
    })

    it.each([
      ['Use the receipt', ['Milk', 'Bread']],
      ['Keep both', ['Pasta', 'Wine', 'Milk', 'Bread']],
    ])('asks what to do with a scanned receipt: %s', async (answer, names) => {
      const read = (name, price) => ({ name, unit_price: price, quantity: 1, total_price: price })
      mockRead.mockResolvedValue({ items: [read('Milk', 4), read('Bread', 2)], total: 6 })
      const { user } = await editBill()
      await toTotal(user)
      await scanOnto(user)
      const sheet = await screen.findByRole('dialog', { name: 'Use the receipt instead of €42.00?' })
      expect(sheet).toHaveTextContent('The 2 items kept aside go with the amount: keep both to have them back.')
      await user.click(within(sheet).getByRole('button', { name: answer }))
      await waitFor(() => expect(db.items.map((it) => it.name)).toEqual(names))
      // What the scan adds is what the receipt says, whatever comes back with it.
      expect(await screen.findByRole('button', { name: /^Milk/ })).toBeInTheDocument()
      expect(screen.queryByText(/items add up to/)).toBeNull()
    })

    it('waits for a change still being saved', async () => {
      const { user } = await editBill()
      await user.click(person('Carl'))
      await toTotal(user)
      expect(itemsLeft()).toEqual([['Dinner', 42, everyone]])
      await user.click(screen.getByRole('button', { name: 'Split by item' }))
      await waitFor(() => expect(itemsLeft().map((it) => it[2])).toEqual([['m-alice', 'm-carl'], ['m-bob', 'm-carl']]))
    })
  })

  it('puts somebody on every item, or takes them off all', async () => {
    db.items = [item('item-1', 'Pasta', '30.00', 'm-alice'), item('item-2', 'Wine', '12.00', 'm-alice', 'm-bob')]
    const { user } = await editBill()
    await user.click(person('Carl'))
    await waitFor(() => expect(itemsLeft().map((it) => it[2])).toEqual([['m-alice', 'm-carl'], ['m-alice', 'm-bob', 'm-carl']]))
    await user.click(person('You'))
    await waitFor(() => expect(itemsLeft().map((it) => it[2])).toEqual([['m-carl'], ['m-bob', 'm-carl']]))
  })

  it('changes an item in its sheet, saving only what changed', async () => {
    db.items = [item('item-1', 'Pasta', '30.00', ...everyone), item('item-2', 'Wine', '12.00', ...everyone)]
    const { user } = await renderBill()
    await user.click(screen.getByRole('button', { name: /^Wine/ }))
    const sheet = within(screen.getByRole('dialog', { name: 'Edit item' }))
    await user.click(sheet.getByRole('button', { name: 'One more' }))
    await user.click(sheet.getByRole('button', { name: 'Just me' }))
    await user.click(sheet.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(itemsLeft()[1]).toEqual(['Wine', 24, ['m-alice']]))
    expect(writes.find((w) => w.table === 'items').payload).toEqual({ unit_price: 12, quantity: 2, total_price: 24 })
    await drawerGone()
    await user.click(screen.getByRole('button', { name: /^Pasta/ }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(db.items.map((it) => it.name)).toEqual(['Wine']))
  })
})

describe('changing who paid', () => {
  const drawer = () => within(screen.getByRole('dialog', { name: 'Who paid?' }))

  it('is one tap for one person, all or nothing', async () => {
    const { user } = await editBill()
    await user.click(screen.getByRole('button', { name: /^Paid by / }))
    await user.click(drawer().getByRole('button', { name: 'Bob' }))
    await drawerGone()
    expect(rpcCalls).toEqual([{ fn: 'set_bill_payers', args: { target_bill_id: 'bill-1', single_paid_by: 'm-bob', payers: [] } }])
    expect(person('Bob')).toHaveAccessibleName('Bob, €10.00, paid')
    expect(writes.filter((w) => w.table === 'bill_payers')).toEqual([])
  })

  it('asks for the amounts to be put right once the total has changed', async () => {
    db.bill.paid_by = null
    db.bill.bill_payers = [{ member_id: 'm-alice', amount: '20.00' }, { member_id: 'm-bob', amount: '5.00' }]
    const { user } = await renderBill()
    expect(screen.getByText(/You and Bob paid €25.00, but the bill is €30.00 now/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Fix it' }))
    expect(drawer().getByText('€5.00 still to share out.')).toBeInTheDocument()
    await user.clear(drawer().getByLabelText('What Bob paid'))
    await user.type(drawer().getByLabelText('What Bob paid'), '10')
    await user.click(drawer().getByRole('button', { name: 'Done' }))
    await waitFor(() =>
      expect(rpcCalls.at(-1)?.args).toEqual({
        target_bill_id: 'bill-1',
        single_paid_by: null,
        payers: [{ member_id: 'm-alice', amount: 20 }, { member_id: 'm-bob', amount: 10 }],
      })
    )
    await waitFor(() => expect(screen.queryByText(/but the bill is/)).toBeNull())
  })
})

describe('items that arrive before the bill', () => {
  it("can be seen but not touched until it's here", async () => {
    let membersArrive
    mockFetchAllGroupMembers.mockReturnValue(new Promise((resolve) => (membersArrive = () => resolve(MEMBERS))))
    db.items.push({ ...db.items[0], id: 'item-2', name: 'Wine', name_suggested: true, printed_name: 'WN RD' })
    render(page())
    const check = await screen.findByText('Check') // the names an AI suggested
    expect(check.closest('[inert]')).not.toBeNull()
    const rows = [...document.querySelectorAll('.slip-item-row')]
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row.closest('[inert]')).not.toBeNull()
    membersArrive()
    await waitFor(() => expect(check.closest('[inert]')).toBeNull())
    expect(document.querySelectorAll('.slip-item-row')).toHaveLength(2)
  })
})

describe('a bill that was only money handed over', () => {
  beforeEach(() => {
    navigate.mockReset()
    db.bill.title = 'Debt'
    db.items = [item('item-1', 'Debt', '14.60', 'm-bob')]
  })
  const turned = () => rpcCalls.filter((c) => c.fn === 'turn_into_payments')

  it('asks, and opens the payment in History once it is one', async () => {
    const { user } = await renderBill()
    expect(screen.getByRole('heading', { name: 'Did you just give Bob money?' })).toBeInTheDocument()
    expect(screen.getByText(/it stops counting as Bob's spending/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Yes, a payment' }))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    const [{ args }] = turned()
    expect(args).toEqual({ target_group_id: 'group-1', turning: [{ bill_id: 'bill-1', payment_id: expect.any(String) }] })
    expect(navigate).toHaveBeenCalledWith('/groups/group-1/history', { replace: true, state: { open: args.turning[0].payment_id } })
  })

  it('remembers that it is a real bill', async () => {
    const { user } = await renderBill()
    await user.click(screen.getByRole('button', { name: 'No, a real bill' }))
    await waitFor(() => expect(screen.queryByText(/just give/)).toBeNull())
    expect(writes).toMatchObject([{ table: 'bills', op: 'update', payload: { real_bill: true } }])
  })

  it('says whose spending it is from each side', async () => {
    db.bill.paid_by = 'm-bob'
    db.items = [item('item-1', 'Debt', '14.60', 'm-alice')]
    await renderBill()
    expect(screen.getByRole('heading', { name: 'Did Bob just give you money?' })).toBeInTheDocument()
    expect(screen.getByText(/it stops counting as your spending/)).toBeInTheDocument()
  })

  it('names both when neither is you', async () => {
    db.bill.paid_by = 'm-bob'
    db.items = [item('item-1', 'Debt', '14.60', 'm-carl')]
    await renderBill()
    expect(screen.getByRole('heading', { name: 'Did Bob just give Carl money?' })).toBeInTheDocument()
  })

  it('asks nothing about an ordinary name, but offers it while editing', async () => {
    db.bill.title = 'Tickets'
    const { user } = await renderBill()
    expect(screen.queryByRole('region', { name: 'Bill or payment' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Edit the bill' }))
    expect(screen.getByRole('heading', { name: 'Only €14.60 handed to Bob?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Turn it into a payment' }))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
  })

  it('never offers it for a bill somebody else shares', async () => {
    db.items = [item('item-1', 'Debt', '14.60', 'm-bob', 'm-carl')]
    await editBill()
    expect(screen.queryByRole('region', { name: 'Bill or payment' })).toBeNull()
  })

  it('stays on the bill when no answer came, and asks for the same payment again', async () => {
    db.fail = ['turn_into_payments']
    const { user } = await renderBill()
    await user.click(screen.getByRole('button', { name: 'Yes, a payment' }))
    expect(await screen.findByText(/it can't be turned twice/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Yes, a payment' }))
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1))
    expect(turned()[1]).toEqual(turned()[0])
  })
})
