import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BillView from './BillView'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { billViewCache } from '../lib/billViewCache'
import { clearAllLruCaches } from '../lib/lruCache'

// Black-box tests for "Picking your own items" on BillView (docs/brief/pick-your-own-items.md:
// points 1–6, 25–28, 31). Invented names and amounts only.
const { writes, rpcCalls, db, mockFetchAllGroupMembers, mockNavigate } = vi.hoisted(() => ({
  writes: [],
  rpcCalls: [],
  db: {},
  mockFetchAllGroupMembers: vi.fn(),
  mockNavigate: vi.fn(),
}))

function apply({ table, op, payload, filters }) {
  const matches = (row) =>
    filters.every(([kind, col, val]) => (kind === 'in' ? val.includes(row[col]) : row[col] === val))
  if (table === 'bills' && op === 'update') Object.assign(db.bill, payload)
  if (table === 'group_members' && op === 'insert') {
    const added = [payload].flat().map((row, i) => ({
      id: `m-guest-${db.members.length + i}`,
      userId: null,
      active: true,
      isGuest: true,
      name: row.guest_name ?? row.name ?? 'Guest',
      ...row,
    }))
    db.members.push(...added)
    mockFetchAllGroupMembers.mockResolvedValue(structuredClone(db.members))
    return added.map((m) => ({
      id: m.id,
      group_id: 'group-1',
      user_id: null,
      guest_name: m.name,
      is_guest: true,
      active: true,
    }))
  }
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
    if (table === 'bills') return { data: structuredClone(db.bill), error: null }
    if (table === 'groups') return { data: { id: 'group-1', name: 'Trip', is_personal: db.isPersonal }, error: null }
    if (table === 'items') return { data: structuredClone(db.items), error: null }
    if (table === 'group_members') {
      return {
        data: db.members.map((m) => ({
          id: m.id,
          group_id: 'group-1',
          user_id: m.userId ?? null,
          guest_name: m.isGuest ? m.name : null,
          is_guest: m.isGuest,
          active: m.active,
        })),
        error: null,
      }
    }
    return { data: [], error: null }
  }
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: (col, val) => (q.filters.push(['eq', col, val]), chain),
    in: (col, val) => (q.filters.push(['in', col, val]), chain),
    single: () => ((q.single = true), chain),
    maybeSingle: () => ((q.single = true), chain),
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
        const failIdx = db.fail.indexOf(fn)
        if (failIdx >= 0) {
          db.fail.splice(failIdx, 1)
          return Promise.resolve({ data: null, error: { message: 'Not saved' } })
        }
        if (fn === 'get_picking') return Promise.resolve({ data: structuredClone(db.picking), error: null })
        if (fn === 'get_usual_for_everyone') return Promise.resolve({ data: structuredClone(db.usualForEveryone), error: null })
        if (fn === 'start_picking') {
          const personIds = args.person_ids ?? []
          const everyoneIds = new Set(args.everyone_item_ids ?? [])
          db.picking = {
            phase: 'picking',
            live: true,
            link: 'tok-start-1',
            expires_at: '2027-01-09T12:00:00Z',
            bill: {
              title: db.bill.title,
              currency: 'EUR',
              total: db.items.reduce((sum, it) => sum + Number(it.total_price), 0),
              payers: [{ id: 'm-alice', name: 'Alice' }],
            },
            people: db.members
              .filter((m) => personIds.includes(m.id))
              .map((m) => ({
                id: m.id,
                name: m.name,
                avatar: null,
                account: !m.isGuest,
                active: m.active,
                status: 'none',
                unsigned: false,
                free: true,
              })),
            items: db.items.map((it) => ({
              id: it.id,
              name: it.name,
              price: Number(it.total_price),
              quantity: Number(it.quantity),
              state: everyoneIds.has(it.id) ? 'everyone' : 'open',
              picks: {},
              shares: everyoneIds.has(it.id)
                ? Object.fromEntries(personIds.map((pid) => [pid, 1]))
                : Object.fromEntries(personIds.map((pid) => [pid, 1])),
            })),
          }
          return Promise.resolve({ data: structuredClone(db.picking), error: null })
        }
        if (fn === 'add_to_picking') {
          const m = db.members.find((row) => row.id === args.person_id)
          if (db.picking && m && !db.picking.people.some((p) => p.id === m.id)) {
            db.picking.people.push({
              id: m.id,
              name: m.name,
              avatar: null,
              account: !m.isGuest,
              active: m.active,
              status: 'none',
              unsigned: false,
              free: true,
            })
          }
          return Promise.resolve({ data: structuredClone(db.picking), error: null })
        }
        if (fn === 'stop_picking') {
          if (db.picking) {
            db.picking.live = false
            const hasLeft = db.picking.items.some((it) => it.state === 'open' && Object.keys(it.picks ?? {}).length === 0)
            db.picking.phase = hasLeft ? 'checking' : 'settled'
          }
          return Promise.resolve({ data: structuredClone(db.picking), error: null })
        }
        if (fn === 'settle_left') {
          if (db.picking) {
            const ids = new Set(args.item_ids ?? [])
            const who = args.person_ids
            for (const it of db.picking.items) {
              if (!ids.has(it.id)) continue
              if (!who) {
                it.state = 'everyone'
              } else {
                it.state = 'decided'
                it.picks = Object.fromEntries(who.map((id) => [id, 1]))
              }
            }
            const remaining = db.picking.items.filter((it) => it.state === 'open' && Object.keys(it.picks ?? {}).length === 0)
            if (remaining.length === 0) db.picking.phase = 'settled'
          }
          return Promise.resolve({ data: structuredClone(db.picking), error: null })
        }
        return Promise.resolve({ data: null, error: null })
      },
      channel: () => channel,
      removeChannel: () => {},
    },
  }
})

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-alice' } }) }))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/readReceipt', () => ({ readReceipt: vi.fn(() => new Promise(() => {})), serviceName: () => 'Free OCR' }))
vi.mock('../lib/categories', () => ({ fetchCategories: async () => [{ id: 'c1', name: 'Groceries', color: 'green' }] }))
vi.mock('../components/PrintableRecap', () => ({ PrintableBillRecap: () => null }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1', billId: db.bill.id }),
  useNavigate: () => mockNavigate,
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const BASE_MEMBERS = [
  { id: 'm-alice', userId: 'user-alice', name: 'Alice', active: true, isGuest: false },
  { id: 'm-marta', userId: 'user-marta', name: 'Marta', active: true, isGuest: false },
  { id: 'm-luca', userId: 'user-luca', name: 'Luca', active: true, isGuest: false },
]

const shares = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))

function makeItem(id, name, price, quantity, ...ids) {
  return {
    id,
    name,
    unit_price: String(price / quantity),
    quantity: String(quantity),
    total_price: String(price),
    category_id: null,
    item_shares: shares(...ids),
  }
}

function makePicking(overrides = {}) {
  return {
    phase: 'picking',
    live: true,
    link: 'tok-live-1',
    expires_at: '2027-01-09T12:00:00Z',
    bill: {
      title: 'Esselunga',
      currency: 'EUR',
      total: 42,
      payers: [{ id: 'm-alice', name: 'Alice' }],
    },
    people: [
      { id: 'm-alice', name: 'Alice', avatar: null, account: true, active: true, status: 'done', unsigned: false, free: false },
      { id: 'm-marta', name: 'Marta', avatar: null, account: true, active: true, status: 'done', unsigned: false, free: false },
      { id: 'm-luca', name: 'Luca', avatar: null, account: true, active: true, status: 'picking', unsigned: false, free: false },
      { id: 'm-nina', name: 'Nina', avatar: null, account: true, active: true, status: 'none', unsigned: false, free: true },
      { id: 'm-sara', name: 'Sara', avatar: null, account: false, active: true, status: 'none', unsigned: false, free: true },
      { id: 'm-leo', name: 'Leo', avatar: null, account: true, active: true, status: 'none', unsigned: false, free: true },
    ],
    items: [
      { id: 'item-1', name: 'Pasta', price: 12, quantity: 1, state: 'open', picks: { 'm-alice': 1 }, shares: { 'm-alice': 1 } },
      { id: 'item-2', name: 'Oil', price: 10, quantity: 1, state: 'everyone', picks: {}, shares: { 'm-alice': 1, 'm-marta': 1 } },
      { id: 'item-3', name: 'Cheese', price: 20, quantity: 1, state: 'open', picks: {}, shares: { 'm-alice': 1, 'm-marta': 1 } },
    ],
    ...overrides,
  }
}

const page = () => (
  <CurrencyProvider>
    <BillView />
  </CurrencyProvider>
)

async function renderBill() {
  const user = userEvent.setup({ delay: null })
  render(page())
  await waitFor(() => expect(screen.getByRole('heading', { name: db.bill.title })).toBeInTheDocument())
  return { user }
}

beforeEach(() => {
  clearAllLruCaches()
  writes.length = 0
  rpcCalls.length = 0
  mockNavigate.mockReset()
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  db.members = structuredClone(BASE_MEMBERS)
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(structuredClone(db.members))
  db.isPersonal = false
  db.fail = []
  db.picking = null
  db.usualForEveryone = []
  db.bill = {
    id: 'bill-1',
    title: 'Esselunga',
    note: '',
    paid_by: 'm-alice',
    category_id: null,
    default_buyer_ids: null,
    created_at: '2027-01-02T10:00:00Z',
    bill_payers: [],
  }
  db.items = [
    makeItem('item-1', 'Pasta', 12, 1, 'm-alice', 'm-marta'),
    makeItem('item-2', 'Milk', 4, 1, 'm-alice', 'm-marta'),
    makeItem('item-3', 'Discount', -2, 1, 'm-alice', 'm-marta'),
  ]
})

afterEach(() => {
  vi.restoreAllMocks()
  clearAllLruCaches()
})

describe('BillView — starting picking', () => {
  it('shows "Let everyone pick theirs" on an itemized bill in a shared group of 2+', async () => {
    await renderBill()
    expect(await screen.findByRole('button', { name: /Let everyone pick theirs/i })).toBeInTheDocument()
  })

  it('hides or disables "Let everyone pick theirs" in Personal space', async () => {
    db.isPersonal = true
    await renderBill()
    await waitFor(() => expect(screen.queryByRole('button', { name: /You, / })).toBeNull())
    expect(screen.queryByRole('button', { name: /Let everyone pick theirs/i })).toBeNull()
  })

  it('hides "Let everyone pick theirs" for a single-amount bill (fewer than 2 items)', async () => {
    db.items = [makeItem('item-1', 'Esselunga', 40, 1, 'm-alice', 'm-marta')]
    await renderBill()
    await waitFor(() => expect(rpcCalls.some((c) => c.fn === 'get_picking')).toBe(true))
    expect(screen.queryByRole('button', { name: /Let everyone pick theirs/i })).toBeNull()
  })

  it('hides "Let everyone pick theirs" in a group with fewer than 2 active people', async () => {
    db.members = [BASE_MEMBERS[0]]
    db.items = [
      makeItem('item-1', 'Pasta', 12, 1, 'm-alice'),
      makeItem('item-2', 'Milk', 4, 1, 'm-alice'),
    ]
    mockFetchAllGroupMembers.mockResolvedValue(structuredClone(db.members))
    await renderBill()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit the bill' })).toBeEnabled())
    expect(screen.queryByRole('button', { name: /Let everyone pick theirs/i })).toBeNull()
  })

  it('hides "Let everyone pick theirs" when only 1 active person remains (even if an inactive member is on the bill)', async () => {
    db.members = [BASE_MEMBERS[0], { ...BASE_MEMBERS[1], active: false }]
    mockFetchAllGroupMembers.mockResolvedValue(structuredClone(db.members))
    await renderBill()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit the bill' })).toBeEnabled())
    expect(screen.queryByRole('button', { name: /Let everyone pick theirs/i })).toBeNull()
  })

  it('hides or disables "Let everyone pick theirs" while offline', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    billViewCache.set('group-1:bill-1', {
      group: { is_personal: false },
      bill: db.bill,
      billPayers: [],
      allMembers: db.members,
      categories: [],
      items: db.items,
    })
    render(page())
    await screen.findByRole('heading', { name: 'Esselunga' })
    const btn = screen.queryByRole('button', { name: /Let everyone pick theirs/i })
    expect(btn === null || btn.disabled).toBe(true)
  })

  it('opens "Is everybody here?" with bill sharers pre-selected, enforces at least 2, and allows toggling group members', async () => {
    const { user } = await renderBill()
    await user.click(await screen.findByRole('button', { name: /Let everyone pick theirs/i }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Is everybody here\?/i)).toBeInTheDocument()

    // Alice and Marta are on the bill; Luca is not.
    const aliceBtn = within(dialog).getByRole('button', { name: /Alice|You/i })
    const martaBtn = within(dialog).getByRole('button', { name: /Marta/i })
    const lucaBtn = within(dialog).getByRole('button', { name: /Luca/i })
    expect(aliceBtn).toHaveAttribute('aria-pressed', 'true')
    expect(martaBtn).toHaveAttribute('aria-pressed', 'true')
    expect(lucaBtn).toHaveAttribute('aria-pressed', 'false')

    // Cannot go below 2 selected people.
    expect(aliceBtn).toBeDisabled()
    expect(martaBtn).toBeDisabled()

    // Tapping Luca brings Luca in, and now others can be tapped out.
    await user.click(lucaBtn)
    expect(lucaBtn).toHaveAttribute('aria-pressed', 'true')
    expect(within(dialog).getByRole('button', { name: /Add a guest/i })).toBeInTheDocument()
  })

  it('pre-ticks free/discount items and last-time "everyone" items, saying "Ticked like last time." only when history ticked something', async () => {
    db.usualForEveryone = [{ name: 'Milk', printed_name: 'MILK', everyone: true }]
    const { user } = await renderBill()
    await user.click(await screen.findByRole('button', { name: /Let everyone pick theirs/i }))

    const dialog = await screen.findByRole('dialog')
    // Move to "What's for everyone anyway?" step if multi-step
    const nextBtn = within(dialog).queryByRole('button', { name: /Next|Continue|What['’]s for everyone/i })
    if (nextBtn) await user.click(nextBtn)

    expect(within(dialog).getByText(/What['’]s for everyone anyway\?/i)).toBeInTheDocument()
    expect(within(dialog).getByText(/Ticked like last time\./i)).toBeInTheDocument()

    // Milk (from history) and Discount (<= 0) ticked; Pasta not ticked.
    const milk = within(dialog).getByRole('checkbox', { name: /Milk/i })
    const discount = within(dialog).getByRole('checkbox', { name: /Discount/i })
    const pasta = within(dialog).getByRole('checkbox', { name: /Pasta/i })
    expect(milk).toBeChecked()
    expect(discount).toBeChecked()
    expect(pasta).not.toBeChecked()
  })

  it('omits "Ticked like last time." when only free/discount items are pre-ticked', async () => {
    db.usualForEveryone = []
    const { user } = await renderBill()
    await user.click(await screen.findByRole('button', { name: /Let everyone pick theirs/i }))
    const dialog = await screen.findByRole('dialog')
    const nextBtn = within(dialog).queryByRole('button', { name: /Next|Continue|What['’]s for everyone/i })
    if (nextBtn) await user.click(nextBtn)

    expect(within(dialog).getByRole('checkbox', { name: /Discount/i })).toBeChecked()
    expect(within(dialog).queryByText(/Ticked like last time\./i)).toBeNull()
  })

  it('calls start_picking from "Show the QR code" and renders Copy link, Share link, statuses, and Pick mine', async () => {
    const shareSpy = vi.fn(() => Promise.resolve())
    Object.defineProperty(window.navigator, 'share', { value: shareSpy, configurable: true })
    db.usualForEveryone = [{ name: 'Milk', printed_name: 'MILK', everyone: true }]
    const { user } = await renderBill()
    await user.click(await screen.findByRole('button', { name: /Let everyone pick theirs/i }))
    const dialog = await screen.findByRole('dialog')
    const nextBtn = within(dialog).queryByRole('button', { name: /Next|Continue|What['’]s for everyone/i })
    if (nextBtn) await user.click(nextBtn)

    await user.click(within(dialog).getByRole('button', { name: /Show the QR code/i }))
    await waitFor(() => expect(rpcCalls.some((c) => c.fn === 'start_picking')).toBe(true))

    const startCall = rpcCalls.find((c) => c.fn === 'start_picking')
    expect(startCall.args.target_bill_id).toBe('bill-1')
    expect(startCall.args.person_ids).toEqual(expect.arrayContaining(['m-alice', 'm-marta']))
    expect(startCall.args.everyone_item_ids).toEqual(expect.arrayContaining(['item-2', 'item-3']))
    expect(startCall.args.everyone_item_ids).not.toContain('item-1')

    expect(await screen.findByRole('button', { name: /Copy link/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Share link/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Pick mine/i })).toHaveAttribute('href', '/groups/group-1/bills/bill-1/pick')
    expect(screen.getAllByText(/not yet/i).length).toBeGreaterThanOrEqual(2)
    delete window.navigator.share
  })

  it('shows "2 of 6 have picked" while picking is unfinished and reopens the QR view with stop_picking', async () => {
    db.picking = makePicking()
    const { user } = await renderBill()

    const progressBtn = await screen.findByRole('button', { name: /2 of 6 have picked/i })
    await user.click(progressBtn)

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: /Copy link/i })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /Add a guest/i })).toBeInTheDocument()
    const stopBtn = within(dialog).getByRole('button', { name: /Turn the link off/i })
    await user.click(stopBtn)
    // Allow a confirmation step if the app asks before turning the link off.
    const dialogs = screen.queryAllByRole('dialog')
    const lastDialog = dialogs[dialogs.length - 1]
    if (lastDialog && lastDialog !== dialog) {
      await user.click(within(lastDialog).getByRole('button', { name: /Turn|Stop|Off|Yes|Confirm/i }))
    }
    await waitFor(() => expect(rpcCalls.some((c) => c.fn === 'stop_picking')).toBe(true))
  })
})

describe('BillView — what nobody picked and unsigned warning', () => {
  it('shows "Nobody picked these 3" with counted leftovers and settles individually or all at once', async () => {
    db.picking = makePicking({
      phase: 'checking',
      live: false,
      people: [
        { id: 'm-alice', name: 'Alice', avatar: null, account: true, active: true, status: 'done', unsigned: false, free: false },
        { id: 'm-marta', name: 'Marta', avatar: null, account: true, active: true, status: 'done', unsigned: false, free: false },
      ],
      items: [
        { id: 'item-a', name: 'Beer', price: 12, quantity: 6, state: 'open', picks: { 'm-alice': 4 }, shares: { 'm-alice': 10, 'm-marta': 2 } },
        { id: 'item-b', name: 'Juice', price: 6, quantity: 6, state: 'open', picks: {}, shares: { 'm-alice': 1, 'm-marta': 1 } },
        { id: 'item-c', name: 'Bread', price: 4, quantity: 1, state: 'open', picks: {}, shares: { 'm-alice': 1, 'm-marta': 1 } },
      ],
    })
    const { user } = await renderBill()

    expect(await screen.findByText(/Nobody picked these 3/i)).toBeInTheDocument()
    expect(screen.getByText(/Beer, 2 of 6/)).toBeInTheDocument()
    expect(screen.getByText(/Juice ×6/)).toBeInTheDocument()
    expect(screen.getByText(/Bread/)).toBeInTheDocument()

    // Settle all 3 for everyone at once.
    const allBtn = screen.getByRole('button', { name: /All 3 were for everyone/i })
    await user.click(allBtn)

    await waitFor(() => expect(rpcCalls.some((c) => c.fn === 'settle_left')).toBe(true))
    const settleCall = rpcCalls.find((c) => c.fn === 'settle_left')
    expect(settleCall.args.target_bill_id).toBe('bill-1')
    expect(settleCall.args.item_ids).toEqual(expect.arrayContaining(['item-a', 'item-b', 'item-c']))
    expect(settleCall.args.person_ids == null).toBe(true)
    expect(await screen.findByText(/Everything is settled/i)).toBeInTheDocument()
  })

  it('settles one leftover item via "Somebody had it" with chosen person ids', async () => {
    db.picking = makePicking({
      phase: 'checking',
      live: false,
      people: [
        { id: 'm-alice', name: 'Alice', avatar: null, account: true, active: true, status: 'done', unsigned: false, free: false },
        { id: 'm-marta', name: 'Marta', avatar: null, account: true, active: true, status: 'done', unsigned: false, free: false },
      ],
      items: [
        { id: 'item-c', name: 'Bread', price: 4, quantity: 1, state: 'open', picks: {}, shares: { 'm-alice': 1, 'm-marta': 1 } },
      ],
    })
    const { user } = await renderBill()

    expect(await screen.findByText(/Nobody picked/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Somebody had (it|Bread)/i }))
    await user.click(screen.getByRole('button', { name: /^Marta$/i }))
    const dialogs = screen.queryAllByRole('dialog')
    const picker = dialogs[dialogs.length - 1]
    const saveWho = picker
      ? within(picker).queryByRole('button', { name: /^(Save|Done|Confirm|That['’]s who|They had it)/i })
      : screen.queryAllByRole('button', { name: /^(Save|Done|Confirm|That['’]s who|They had it)/i })[0]
    if (saveWho) await user.click(saveWho)

    await waitFor(() => expect(rpcCalls.some((c) => c.fn === 'settle_left')).toBe(true))
    const call = rpcCalls.find((c) => c.fn === 'settle_left')
    expect(call.args.item_ids).toEqual(['item-c'])
    expect(call.args.person_ids).toContain('m-marta')
  })

  it('warns when someone with an account had items picked without signing in', async () => {
    db.picking = makePicking({
      people: [
        { id: 'm-alice', name: 'Alice', avatar: null, account: true, active: true, status: 'done', unsigned: false, free: false },
        { id: 'm-marta', name: 'Marta', avatar: null, account: true, active: true, status: 'done', unsigned: true, free: false },
      ],
    })
    await renderBill()
    expect(await screen.findByText(/Marta's items were picked without signing in\./i)).toBeInTheDocument()
  })
})

describe('BillView — locks while picking is not settled', () => {
  it('prevents changing who had what or collapsing to one amount while picking is active, while keeping name/price/quantity editing', async () => {
    db.picking = makePicking()
    const { user } = await renderBill()

    await screen.findByRole('button', { name: /2 of 6 have picked/i })
    await user.click(screen.getByRole('button', { name: 'Edit the bill' }))

    // Cannot collapse to one amount.
    const oneAmount = screen.queryByRole('radio', { name: /One amount/i }) ?? screen.queryByRole('button', { name: /One amount/i })
    if (oneAmount) {
      expect(oneAmount.disabled || oneAmount.getAttribute('aria-disabled') === 'true').toBe(true)
    }

    // Adding an item stays available, and opening an item still exposes name/price/quantity.
    expect(screen.getByRole('button', { name: 'Add an item' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: /^Pasta/i }))
    const sheet = screen.queryByRole('dialog')
    if (sheet) {
      expect(within(sheet).getByLabelText(/Item/i)).toBeEnabled()
      expect(within(sheet).getByLabelText(/Price/i)).toBeEnabled()
      // No member toggle buttons enabled for changing who had what.
      const martaToggle = within(sheet).queryByRole('button', { name: /^Marta/i })
      if (martaToggle) expect(martaToggle).toBeDisabled()
    }
  })
})
