import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BillView from './BillView'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { billViewCache } from '../lib/billViewCache'
import { clearAllLruCaches } from '../lib/lruCache'
import { clearQueue } from '../lib/receiptQueue'

const {
  writes,
  rpcCalls,
  db,
  channels,
  mockFetchAllGroupMembers,
  mockRead,
  navigate,
  nextId,
} = vi.hoisted(() => {
  let seq = 100
  return {
    writes: [],
    rpcCalls: [],
    db: {},
    channels: [],
    mockFetchAllGroupMembers: vi.fn(),
    mockRead: vi.fn(),
    navigate: vi.fn(),
    nextId: (prefix = 'id') => `${prefix}-${++seq}`,
  }
})

const MEMBERS = [
  { id: 'm-alice', userId: 'user-alice', name: 'Alice', active: true, isGuest: false },
  { id: 'm-bob', name: 'Bob', active: true, isGuest: false },
  { id: 'm-carl', name: 'Carl', active: true, isGuest: false },
]

function roundMoney(value) {
  const rounded = Math.round(Number(value) * 100) / 100
  return Object.is(rounded, -0) ? 0 : rounded
}

function matchesFilters(row, filters) {
  return filters.every(({ op, col, val }) => {
    if (op === 'eq') return row[col] === val
    if (op === 'neq') return row[col] !== val
    if (op === 'in') return Array.isArray(val) && val.includes(row[col])
    if (op === 'is') return row[col] === val
    return true
  })
}

function consumeFail(key) {
  if (!db.fail || !Object.prototype.hasOwnProperty.call(db.fail, key)) return null
  const entry = db.fail[key]
  delete db.fail[key]
  if (!entry) return null
  return { message: typeof entry === 'string' ? entry : entry.message ?? 'Simulated failure' }
}

function makeBillRow(selectCols = '*') {
  const row = structuredClone(db.bill)
  if (typeof selectCols === 'string' && selectCols.includes('groups')) {
    row.groups = structuredClone(db.group)
  }
  if (typeof selectCols === 'string' && selectCols.includes('bill_payers')) {
    row.bill_payers = structuredClone(db.bill.bill_payers ?? [])
  }
  if (typeof selectCols === 'string' && selectCols.includes('items')) {
    row.items = structuredClone(db.items)
  }
  return row
}

function allItemShares() {
  return db.items.flatMap((it) =>
    (it.item_shares ?? []).map((s) => ({
      item_id: it.id,
      member_id: s.member_id,
      shares: s.shares,
    })),
  )
}

function apply({ table, op, payload, filters, selectCols }) {
  writes.push({ table, op, payload: structuredClone(payload), filters: structuredClone(filters) })
  if (typeof db.beforeWrite === 'function') {
    db.beforeWrite({ table, op, payload, filters })
  }

  const failErr = consumeFail(`${op} ${table}`)
  if (failErr) return { data: null, error: failErr }

  if (table === 'bills') {
    if (op === 'select') {
      const row = makeBillRow(selectCols)
      const rows = matchesFilters(row, filters) ? [row] : []
      return { data: rows, error: null }
    }
    if (op === 'update') {
      if (matchesFilters(db.bill, filters)) {
        Object.assign(db.bill, structuredClone(payload))
        return { data: [makeBillRow(selectCols)], error: null }
      }
      return { data: [], error: null }
    }
    return { data: [], error: null }
  }

  if (table === 'groups') {
    if (op === 'select') {
      const rows = matchesFilters(db.group, filters) ? [structuredClone(db.group)] : []
      return { data: rows, error: null }
    }
    return { data: [], error: null }
  }

  if (table === 'bill_payers') {
    db.bill.bill_payers = db.bill.bill_payers ?? []
    if (op === 'select') {
      const rows = db.bill.bill_payers.filter((p) => matchesFilters(p, filters))
      return { data: structuredClone(rows), error: null }
    }
    if (op === 'insert' || op === 'upsert') {
      const items = Array.isArray(payload) ? payload : [payload]
      const saved = []
      for (const raw of items) {
        const next = {
          bill_id: raw.bill_id ?? db.bill.id,
          member_id: raw.member_id,
          amount: raw.amount,
        }
        const idx = db.bill.bill_payers.findIndex(
          (p) => p.bill_id === next.bill_id && p.member_id === next.member_id,
        )
        if (idx >= 0) db.bill.bill_payers[idx] = next
        else db.bill.bill_payers.push(next)
        saved.push(structuredClone(next))
      }
      return { data: saved, error: null }
    }
    if (op === 'delete') {
      const removed = db.bill.bill_payers.filter((p) => matchesFilters(p, filters))
      db.bill.bill_payers = db.bill.bill_payers.filter((p) => !matchesFilters(p, filters))
      return { data: structuredClone(removed), error: null }
    }
    return { data: [], error: null }
  }

  if (table === 'items') {
    if (op === 'select') {
      const rows = db.items.filter((it) => matchesFilters(it, filters))
      return { data: structuredClone(rows), error: null }
    }
    if (op === 'insert') {
      const incoming = Array.isArray(payload) ? payload : [payload]
      const inserted = incoming.map((raw) => {
        const item = {
          id: raw.id ?? nextId('item'),
          bill_id: raw.bill_id ?? db.bill.id,
          name: raw.name ?? '',
          unit_price: raw.unit_price ?? 0,
          quantity: raw.quantity ?? '1',
          total_price: raw.total_price ?? 0,
          category_id: raw.category_id ?? null,
          set_aside: raw.set_aside ?? null,
          item_shares: structuredClone(raw.item_shares ?? []),
        }
        db.items.push(item)
        return structuredClone(item)
      })
      return { data: inserted, error: null }
    }
    if (op === 'update') {
      const updated = []
      for (const item of db.items) {
        if (matchesFilters(item, filters)) {
          Object.assign(item, structuredClone(payload))
          updated.push(structuredClone(item))
        }
      }
      return { data: updated, error: null }
    }
    if (op === 'upsert') {
      const incoming = Array.isArray(payload) ? payload : [payload]
      const saved = []
      for (const raw of incoming) {
        const existing = db.items.find((it) => it.id === raw.id)
        if (existing) {
          Object.assign(existing, structuredClone(raw))
          saved.push(structuredClone(existing))
        } else {
          const item = {
            id: raw.id ?? nextId('item'),
            bill_id: raw.bill_id ?? db.bill.id,
            name: raw.name ?? '',
            unit_price: raw.unit_price ?? 0,
            quantity: raw.quantity ?? '1',
            total_price: raw.total_price ?? 0,
            category_id: raw.category_id ?? null,
            set_aside: raw.set_aside ?? null,
            item_shares: structuredClone(raw.item_shares ?? []),
          }
          db.items.push(item)
          saved.push(structuredClone(item))
        }
      }
      return { data: saved, error: null }
    }
    if (op === 'delete') {
      const removed = db.items.filter((it) => matchesFilters(it, filters))
      db.items = db.items.filter((it) => !matchesFilters(it, filters))
      return { data: structuredClone(removed), error: null }
    }
  }

  if (table === 'item_shares') {
    if (op === 'select') {
      const rows = allItemShares().filter((s) => matchesFilters(s, filters))
      return { data: structuredClone(rows), error: null }
    }
    if (op === 'insert' || op === 'upsert') {
      const incoming = Array.isArray(payload) ? payload : [payload]
      const saved = []
      for (const raw of incoming) {
        const item = db.items.find((it) => it.id === raw.item_id)
        if (!item) continue
        item.item_shares = item.item_shares ?? []
        const share = {
          item_id: raw.item_id,
          member_id: raw.member_id,
          shares: raw.shares ?? 1,
        }
        const idx = item.item_shares.findIndex((s) => s.member_id === share.member_id)
        if (idx >= 0) item.item_shares[idx] = share
        else item.item_shares.push(share)
        saved.push(structuredClone(share))
      }
      return { data: saved, error: null }
    }
    if (op === 'delete') {
      const removed = []
      for (const item of db.items) {
        const shares = item.item_shares ?? []
        const keep = []
        for (const s of shares) {
          const row = { item_id: item.id, member_id: s.member_id, shares: s.shares }
          if (matchesFilters(row, filters)) removed.push(row)
          else keep.push(s)
        }
        item.item_shares = keep
      }
      return { data: structuredClone(removed), error: null }
    }
  }

  if (table === 'categories') {
    if (op === 'select') {
      const rows = (db.categories ?? []).filter((c) => matchesFilters(c, filters))
      return { data: structuredClone(rows), error: null }
    }
  }

  return { data: [], error: null }
}

function query(table) {
  const state = {
    table,
    op: 'select',
    payload: null,
    filters: [],
    selectCols: '*',
    single: false,
    maybeSingle: false,
    orderBy: null,
  }

  const run = () => {
    const res = apply(state)
    if (res.error) return res
    let rows = Array.isArray(res.data) ? res.data : res.data ? [res.data] : []
    if (state.orderBy && rows.length > 1) {
      const { col, ascending } = state.orderBy
      rows = [...rows].sort((a, b) => {
        if (a[col] === b[col]) return 0
        if (a[col] == null) return 1
        if (b[col] == null) return -1
        return (a[col] < b[col] ? -1 : 1) * (ascending ? 1 : -1)
      })
    }
    if (state.single) {
      if (rows.length === 0) return { data: null, error: { message: 'Not found', code: 'PGRST116' } }
      return { data: rows[0], error: null }
    }
    if (state.maybeSingle) {
      return { data: rows[0] ?? null, error: null }
    }
    return { data: rows, error: null }
  }

  const builder = {
    select(cols = '*') {
      if (state.op === 'select') state.op = 'select'
      state.selectCols = cols
      return builder
    },
    insert(payload) {
      state.op = 'insert'
      state.payload = payload
      return builder
    },
    update(payload) {
      state.op = 'update'
      state.payload = payload
      return builder
    },
    upsert(payload) {
      state.op = 'upsert'
      state.payload = payload
      return builder
    },
    delete() {
      state.op = 'delete'
      return builder
    },
    eq(col, val) {
      state.filters.push({ op: 'eq', col, val })
      return builder
    },
    neq(col, val) {
      state.filters.push({ op: 'neq', col, val })
      return builder
    },
    in(col, val) {
      state.filters.push({ op: 'in', col, val })
      return builder
    },
    is(col, val) {
      state.filters.push({ op: 'is', col, val })
      return builder
    },
    order(col, opts = {}) {
      state.orderBy = { col, ascending: opts.ascending !== false }
      return builder
    },
    limit() {
      return builder
    },
    single() {
      state.single = true
      return builder
    },
    maybeSingle() {
      state.maybeSingle = true
      return builder
    },
    then(resolve, reject) {
      return Promise.resolve(run()).then(resolve, reject)
    },
    catch(reject) {
      return Promise.resolve(run()).catch(reject)
    },
    finally(cb) {
      return Promise.resolve(run()).finally(cb)
    },
  }
  return builder
}

function runRpc(fn, args = {}) {
  rpcCalls.push({ fn, args: structuredClone(args) })
  if (typeof db.beforeRpc === 'function') {
    db.beforeRpc({ fn, args })
  }

  const failErr = consumeFail(fn)
  if (failErr) return { data: null, error: failErr }

  if (fn === 'set_items_aside') {
    const { target_bill_id, buyer_ids } = args
    if (target_bill_id !== db.bill.id) return { data: null, error: null }
    if (db.items.length < 2) return { data: null, error: null }
    if (!Array.isArray(buyer_ids) || !buyer_ids.every((id) => MEMBERS.some((m) => m.id === id))) {
      return { data: null, error: { message: 'Buyer does not belong to this group' } }
    }
    const sum = roundMoney(db.items.reduce((acc, it) => acc + Number(it.total_price), 0))
    const snapshot = db.items.map((it) => ({
      name: it.name,
      unit_price: it.unit_price,
      quantity: it.quantity,
      total_price: it.total_price,
      category_id: it.category_id ?? null,
      shares: (it.item_shares ?? []).map(({ member_id, shares }) => ({ member_id, shares })),
    }))
    const newItemId = nextId('item')
    db.items = [
      {
        id: newItemId,
        bill_id: db.bill.id,
        name: db.bill.title,
        unit_price: sum,
        quantity: '1',
        total_price: sum,
        category_id: null,
        set_aside: snapshot,
        item_shares: buyer_ids.map((member_id) => ({
          item_id: newItemId,
          member_id,
          shares: 1,
        })),
      },
    ]
    return { data: null, error: null }
  }

  if (fn === 'bring_items_back') {
    const { target_item_id } = args
    const idx = db.items.findIndex(
      (it) => it.id === target_item_id && Array.isArray(it.set_aside) && it.set_aside.length > 0,
    )
    if (idx < 0) return { data: null, error: null }
    const holder = db.items[idx]
    const categoryIds = new Set((db.categories ?? []).map((c) => c.id))
    const restored = holder.set_aside.map((s) => {
      const id = nextId('item')
      const validCat = s.category_id && categoryIds.has(s.category_id) ? s.category_id : null
      return {
        id,
        bill_id: db.bill.id,
        name: s.name,
        unit_price: s.unit_price,
        quantity: s.quantity,
        total_price: s.total_price,
        category_id: validCat,
        set_aside: null,
        item_shares: (s.shares ?? []).map(({ member_id, shares }) => ({
          item_id: id,
          member_id,
          shares,
        })),
      }
    })
    db.items.splice(idx, 1, ...restored)
    return { data: null, error: null }
  }

  if (fn === 'set_bill_payers') {
    const { target_bill_id, single_paid_by, payers } = args
    if (target_bill_id !== db.bill.id) return { data: null, error: null }
    db.bill.paid_by = single_paid_by ?? null
    db.bill.bill_payers = (payers ?? []).map((p) => ({
      bill_id: db.bill.id,
      member_id: p.member_id,
      amount: p.amount,
    }))
    return { data: null, error: null }
  }

  return { data: null, error: null }
}

function makeChannel(name) {
  const ch = {
    name,
    listeners: [],
    on(type, filter, callback) {
      ch.listeners.push({ type, filter, callback })
      return ch
    },
    subscribe(cb) {
      if (typeof cb === 'function') cb('SUBSCRIBED')
      return ch
    },
    unsubscribe() {
      const idx = channels.indexOf(ch)
      if (idx >= 0) channels.splice(idx, 1)
      return Promise.resolve('ok')
    },
  }
  channels.push(ch)
  return ch
}

function matchesRealtimeFilter(filterStr, newRow, oldRow) {
  if (!filterStr) return true
  const match = /^([^=]+)=eq\.(.+)$/.exec(filterStr)
  if (!match) return true
  const [, col, val] = match
  const hasNew = newRow && Object.prototype.hasOwnProperty.call(newRow, col)
  const hasOld = oldRow && Object.prototype.hasOwnProperty.call(oldRow, col)
  if (hasNew && String(newRow[col]) === val) return true
  if (hasOld && String(oldRow[col]) === val) return true
  return !hasNew && !hasOld
}

async function emitChange(table, { eventType = 'UPDATE', newRow = {}, oldRow = {} } = {}) {
  const snapshot = [...channels]
  await act(async () => {
    for (const ch of snapshot) {
      for (const listener of ch.listeners) {
        if (listener.type !== 'postgres_changes') continue
        const f = listener.filter ?? {}
        if (f.table && f.table !== table) continue
        if (f.event && f.event !== '*' && f.event !== eventType) continue
        if (!matchesRealtimeFilter(f.filter, newRow, oldRow)) continue
        listener.callback({
          schema: 'public',
          table,
          eventType,
          new: structuredClone(newRow),
          old: structuredClone(oldRow),
        })
      }
    }
  })
}

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: (table) => query(table),
    rpc: (fn, args) => Promise.resolve(runRpc(fn, args)),
    channel: (name) => makeChannel(name),
    removeChannel: (ch) => {
      const idx = channels.indexOf(ch)
      if (idx >= 0) channels.splice(idx, 1)
      return Promise.resolve('ok')
    },
    storage: {
      from: () => ({
        upload: vi.fn().mockResolvedValue({ data: { path: 'receipt.jpg' }, error: null }),
        getPublicUrl: vi.fn().mockReturnValue({ data: { publicUrl: 'https://example.test/receipt.jpg' } }),
        createSignedUrl: vi.fn().mockResolvedValue({ data: { signedUrl: 'https://example.test/receipt.jpg' }, error: null }),
        remove: vi.fn().mockResolvedValue({ data: [], error: null }),
      }),
    },
  },
}))

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-alice' } }) }))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/readReceipt', () => ({ readReceipt: mockRead, serviceName: () => 'Free OCR' }))
vi.mock('../lib/categories', () => ({ fetchCategories: async () => structuredClone(db.categories) }))
vi.mock('../components/PrintableRecap', () => ({ PrintableBillRecap: () => null }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1', billId: db.bill.id }),
  useNavigate: () => navigate,
  Link: ({ to, children, ...props }) => <a href={to} {...props}>{children}</a>,
}))

function installBrowserMocks() {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((q) => ({
      matches: String(q).includes('prefers-reduced-motion'),
      media: q,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
  if (!URL.createObjectURL) {
    URL.createObjectURL = vi.fn(() => 'blob:receipt-preview')
  }
  if (!URL.revokeObjectURL) {
    URL.revokeObjectURL = vi.fn()
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn()
  }
}

function makeItem(overrides = {}) {
  const id = overrides.id ?? nextId('item')
  const memberIds = overrides.memberIds ?? ['m-alice', 'm-bob', 'm-carl']
  const itemShares =
    overrides.item_shares ??
    memberIds.map((member_id) => ({ item_id: id, member_id, shares: 1 }))
  return {
    id,
    bill_id: overrides.bill_id ?? 'bill-1',
    name: overrides.name ?? 'Item',
    unit_price: overrides.unit_price ?? 10,
    quantity: overrides.quantity ?? '1',
    total_price: overrides.total_price ?? 10,
    category_id: overrides.category_id ?? null,
    set_aside: overrides.set_aside ?? null,
    item_shares: itemShares,
  }
}

function resetDb({ bill = {}, items = [], categories = null, group = {} } = {}) {
  db.group = { id: 'group-1', name: 'Household', currency_code: 'EUR', ...group }
  db.categories = categories ?? [{ id: 'c1', name: 'Groceries', color: 'green' }]
  db.bill = {
    id: 'bill-1',
    group_id: 'group-1',
    title: 'Dinner',
    note: '',
    category_id: 'c1',
    paid_by: 'm-alice',
    bill_payers: [],
    default_buyer_ids: null,
    created_at: '2026-12-23T12:00:00.000Z',
    ...bill,
  }
  db.items = items
  db.fail = {}
  db.beforeRpc = null
  db.beforeWrite = null
}

function findFailureMessage() {
  const alert = screen.queryByRole('alert')
  if (alert && alert.textContent.trim()) return alert
  const pattern = /couldn['’]?t|could not|not saved|weren['’]?t saved|failed|try again|went wrong|error|network/i
  const statuses = screen.queryAllByRole('status')
  const match = statuses.find((el) => pattern.test(el.textContent))
  if (match) return match
  return screen.queryByText(pattern)
}

function renderBill() {
  return render(
    <CurrencyProvider>
      <BillView />
    </CurrencyProvider>,
  )
}

async function openEdit(user) {
  const editBtn = await screen.findByRole('button', { name: 'Edit the bill' })
  await user.click(editBtn)
  return editBtn
}

async function openAdd(user) {
  await openEdit(user)
  await new Promise((resolve) => setTimeout(resolve, 420))
  await user.click(screen.getByRole('button', { name: 'Add an item' }))
}

async function scanOnto(user, receiptItems) {
  mockRead.mockResolvedValueOnce({ items: receiptItems })
  const scanBtn = await screen.findByRole('button', { name: 'Scan a receipt' })
  await user.click(scanBtn)
  const fileInput = screen.getByLabelText('Receipt from gallery')
  const file = new File(['fake-image'], 'receipt.jpg', { type: 'image/jpeg' })
  await user.upload(fileInput, file)
  const triggerScan = screen.queryByRole('button', { name: /scan with/i })
  if (triggerScan) {
    await user.click(triggerScan)
  }
}

beforeEach(() => {
  installBrowserMocks()
  writes.length = 0
  rpcCalls.length = 0
  channels.length = 0
  navigate.mockReset()
  mockRead.mockReset()
  mockFetchAllGroupMembers.mockReset()
  mockFetchAllGroupMembers.mockResolvedValue(MEMBERS)
  if (typeof billViewCache?.clear === 'function') billViewCache.clear()
  clearAllLruCaches()
  clearQueue()
  resetDb({
    items: [makeItem({ id: 'it-1', name: 'Dinner', unit_price: 48, total_price: 48 })],
  })
})

afterEach(() => {
  clearQueue()
  if (typeof billViewCache?.clear === 'function') billViewCache.clear()
  clearAllLruCaches()
})

describe('BillView — point 29 (editing saves at once, reverts, and live updates)', () => {
  it('saves name, category, date, note, payer, and sharer toggle at once while editing', async () => {
    const user = userEvent.setup()
    resetDb({
      categories: [
        { id: 'c1', name: 'Groceries', color: 'green' },
        { id: 'c2', name: 'Dining', color: 'orange' },
      ],
      items: [makeItem({ id: 'it-1', name: 'Dinner', unit_price: 30, total_price: 30 })],
    })
    renderBill()

    await openEdit(user)

    const nameInput = screen.getByLabelText('Bill name')
    await user.clear(nameInput)
    await user.type(nameInput, 'Friday Feast')
    await user.tab()

    await waitFor(() => {
      expect(db.bill.title).toBe('Friday Feast')
    })

    // Toggle Bob out of sharing the total
    const bobBtn = screen.getByRole('button', { name: /Bob/i })
    await user.click(bobBtn)
    await waitFor(() => {
      expect(db.items[0].item_shares.map((s) => s.member_id)).not.toContain('m-bob')
    })

    // Note tile
    await user.click(screen.getByRole('button', { name: /Note/i }))
    const noteDialog = await screen.findByRole('dialog')
    const noteBox = within(noteDialog).getByRole('textbox', { name: 'Note' })
    await user.type(noteBox, 'Split tip included')
    await user.click(within(noteDialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => {
      expect(db.bill.note).toBe('Split tip included')
    })

    // Category tile
    await user.click(screen.getByRole('button', { name: /Category/i }))
    const catDialog = await screen.findByRole('dialog')
    const diningOpt = await within(catDialog).findByRole('option', { name: /Dining/i })
    await user.click(diningOpt)
    await user.click(within(catDialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => {
      expect(db.bill.category_id).toBe('c2')
    })

    // Date tile
    await user.click(screen.getByRole('button', { name: /Date/i }))
    const dateDialog = await screen.findByRole('dialog')
    const yesterdayOpt = await within(dateDialog).findByRole('option', { name: /Yesterday/i })
    await user.click(yesterdayOpt)
    await user.click(within(dateDialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => {
      expect(writes.some((w) => w.table === 'bills' && w.op === 'update' && w.payload.created_at)).toBe(true)
    })

    // Who paid tile (one tap picks and closes)
    await user.click(screen.getByRole('button', { name: /Paid by/i }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: /^Bob$/i }))
    await waitFor(() => {
      expect(rpcCalls.some((c) => c.fn === 'set_bill_payers' && c.args.single_paid_by === 'm-bob')).toBe(true)
    })
    expect(db.bill.paid_by).toBe('m-bob')
  })

  it('reverts a failed bill name save, shows a message, and shows what someone else changed meanwhile', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Dinner', note: '' },
      items: [makeItem({ id: 'it-1', name: 'Dinner', unit_price: 30, total_price: 30 })],
    })
    renderBill()

    await openEdit(user)
    db.beforeWrite = ({ table, op }) => {
      if (table === 'bills' && op === 'update') {
        db.bill.title = 'Someone Else Renamed It'
        db.bill.note = 'Left a note meanwhile'
      }
    }
    db.fail['update bills'] = 'Network down'

    const nameInput = screen.getByLabelText('Bill name')
    await user.clear(nameInput)
    await user.type(nameInput, 'My Failed Rename')
    await user.tab()

    await waitFor(() => {
      expect(findFailureMessage()).toBeTruthy()
    })
    await waitFor(() => {
      expect(screen.getByLabelText('Bill name')).toHaveValue('Someone Else Renamed It')
    })
    expect(screen.getByText(/Left a note meanwhile/)).toBeInTheDocument()
  })

  it('reverts a failed sharer toggle and shows an error message', async () => {
    const user = userEvent.setup()
    resetDb({
      items: [makeItem({ id: 'it-1', name: 'Dinner', unit_price: 30, total_price: 30 })],
    })
    renderBill()

    await openEdit(user)
    db.fail['delete item_shares'] = 'Could not update sharers'

    await user.click(screen.getByRole('button', { name: /Bob/i }))
    await waitFor(() => {
      expect(findFailureMessage()).toBeTruthy()
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Bob/i })).toHaveAttribute('aria-pressed', 'true')
    })
    expect(db.items[0].item_shares.map((s) => s.member_id)).toContain('m-bob')
  })

  it('reverts a failed payer change and shows an error message', async () => {
    const user = userEvent.setup()
    resetDb({
      items: [makeItem({ id: 'it-1', name: 'Dinner', unit_price: 30, total_price: 30 })],
    })
    renderBill()

    await openEdit(user)
    db.fail.set_bill_payers = 'Could not save payer'

    await user.click(screen.getByRole('button', { name: /Paid by/i }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: /^Bob$/i }))

    await waitFor(() => {
      expect(findFailureMessage()).toBeTruthy()
    })
    expect(db.bill.paid_by).toBe('m-alice')
    expect(screen.getByRole('button', { name: /Paid by.*You|Paid by.*Alice/i })).toBeInTheDocument()
  })

  it('shows live changes from others while viewing (name, category, date, note, who paid, items)', async () => {
    resetDb({
      categories: [
        { id: 'c1', name: 'Groceries', color: 'green' },
        { id: 'c2', name: 'Dining', color: 'orange' },
      ],
      bill: { title: 'Lunch', category_id: 'c1', note: '', paid_by: 'm-alice', created_at: '2026-12-23T12:00:00.000Z' },
      items: [makeItem({ id: 'it-1', name: 'Sandwich', unit_price: 12, total_price: 12 })],
    })
    renderBill()

    await screen.findByRole('heading', { name: 'Lunch' })
    expect(screen.getByText(/You paid/)).toBeInTheDocument()
    expect(screen.getAllByText(/23 Dec/).length).toBeGreaterThan(0)

    // Ensure realtime channels are subscribed
    await waitFor(() => {
      expect(channels.length).toBeGreaterThan(0)
    })

    // Remote bill change: name, category, date, note, payer
    const prevBill = structuredClone(db.bill)
    db.bill.title = 'Sunday Brunch'
    db.bill.category_id = 'c2'
    db.bill.created_at = '2026-12-20T12:00:00.000Z'
    db.bill.note = 'Window table'
    db.bill.paid_by = 'm-bob'
    await emitChange('bills', { eventType: 'UPDATE', newRow: db.bill, oldRow: prevBill })

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Sunday Brunch' })).toBeInTheDocument()
    })
    expect(screen.getAllByText(/Dining/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/20 Dec/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Window table/).length).toBeGreaterThan(0)
    expect(screen.getByText(/Bob paid/)).toBeInTheDocument()

    // Remote item added
    const addedItem = makeItem({ id: 'it-2', name: 'Coffee', unit_price: 6, total_price: 6, category_id: 'c2' })
    db.items.push(addedItem)
    await emitChange('items', { eventType: 'INSERT', newRow: addedItem })
    await emitChange('item_shares', {
      eventType: 'INSERT',
      newRow: { item_id: 'it-2', member_id: 'm-alice', shares: 1 },
    })

    await waitFor(() => {
      expect(screen.getByText('Coffee')).toBeInTheDocument()
    })
    expect(screen.getByText('€18.00')).toBeInTheDocument()
  })

  it('shows live changes from others while editing (name, category, date, note, who paid, items)', async () => {
    const user = userEvent.setup()
    resetDb({
      categories: [
        { id: 'c1', name: 'Groceries', color: 'green' },
        { id: 'c2', name: 'Travel', color: 'blue' },
      ],
      bill: { title: 'Cab', category_id: 'c1', note: '', paid_by: 'm-alice', created_at: '2026-12-23T12:00:00.000Z' },
      items: [makeItem({ id: 'it-1', name: 'Ride', unit_price: 20, total_price: 20 })],
    })
    renderBill()

    await openEdit(user)
    await waitFor(() => {
      expect(channels.length).toBeGreaterThan(0)
    })

    const prevBill = structuredClone(db.bill)
    db.bill.title = 'Airport Taxi'
    db.bill.category_id = 'c2'
    db.bill.created_at = '2026-12-21T12:00:00.000Z'
    db.bill.note = 'Terminal 2'
    db.bill.paid_by = 'm-carl'
    await emitChange('bills', { eventType: 'UPDATE', newRow: db.bill, oldRow: prevBill })

    await waitFor(() => {
      expect(screen.getByLabelText('Bill name')).toHaveValue('Airport Taxi')
    })
    expect(screen.getByRole('button', { name: /Category.*Travel/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Date.*21 Dec/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Note.*Terminal 2/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Paid by.*Carl/i })).toBeInTheDocument()

    // Remote item added while editing
    const addedItem = makeItem({ id: 'it-2', name: 'Luggage fee', unit_price: 5, total_price: 5 })
    db.items.push(addedItem)
    await emitChange('items', { eventType: 'INSERT', newRow: addedItem })

    await waitFor(() => {
      expect(screen.getByText('Luggage fee')).toBeInTheDocument()
    })
    expect(screen.getByText('€25.00')).toBeInTheDocument()
  })

  it('shows live bill_payers updates while viewing', async () => {
    resetDb({
      bill: { title: 'Groceries', paid_by: 'm-alice', bill_payers: [] },
      items: [makeItem({ id: 'it-1', name: 'Groceries', unit_price: 30, total_price: 30 })],
    })
    renderBill()

    await screen.findByRole('heading', { name: 'Groceries' })
    await waitFor(() => {
      expect(channels.length).toBeGreaterThan(0)
    })

    const prevBill = structuredClone(db.bill)
    db.bill.paid_by = null
    db.bill.bill_payers = [
      { bill_id: 'bill-1', member_id: 'm-alice', amount: 20 },
      { bill_id: 'bill-1', member_id: 'm-bob', amount: 10 },
    ]
    await emitChange('bill_payers', { eventType: 'INSERT', newRow: db.bill.bill_payers[0] })
    await emitChange('bill_payers', { eventType: 'INSERT', newRow: db.bill.bill_payers[1] })
    await emitChange('bills', { eventType: 'UPDATE', newRow: db.bill, oldRow: prevBill })

    await waitFor(() => {
      expect(screen.getByText(/You and Bob paid/i)).toBeInTheDocument()
    })
  })
})

describe('BillView — point 30 (setting items aside and bringing them back)', () => {
  it('switches several items to "Split the total" without asking, calls set_items_aside with who had something, and shows kept-aside copy', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Italian Night' },
      items: [
        makeItem({
          id: 'it-1',
          name: 'Pasta',
          unit_price: 20,
          total_price: 20,
          category_id: 'c1',
          memberIds: ['m-alice'],
        }),
        makeItem({
          id: 'it-2',
          name: 'Wine',
          unit_price: 10,
          total_price: 10,
          category_id: null,
          memberIds: ['m-bob'],
        }),
      ],
    })
    renderBill()

    await openEdit(user)
    await user.click(screen.getByRole('button', { name: 'Split the total' }))

    // No confirmation dialog
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await waitFor(() => {
      const call = rpcCalls.find((c) => c.fn === 'set_items_aside')
      expect(call).toBeDefined()
      expect(call.args.target_bill_id).toBe('bill-1')
      expect([...call.args.buyer_ids].sort()).toEqual(['m-alice', 'm-bob'])
    })

    // Editing copy
    await waitFor(() => {
      expect(screen.getByText('One amount, 2 items kept aside')).toBeInTheDocument()
    })

    // What's set aside counts nowhere (Carl is excluded, no Pasta/Wine listed as active items)
    expect(screen.queryByText('Pasta')).not.toBeInTheDocument()
    expect(screen.queryByText('Wine')).not.toBeInTheDocument()
    expect(db.items).toHaveLength(1)
    expect(db.items[0].total_price).toBe(30)
    expect(db.items[0].set_aside).toHaveLength(2)

    // Viewing copy
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => {
      expect(screen.getByText('One amount. Its 2 items are kept aside.')).toBeInTheDocument()
    })
    // Each of Alice and Bob has €15.00; Alice lent €15.00; Carl not sharing
    expect(screen.getByText(/You lent €15\.00/)).toBeInTheDocument()
    expect(screen.queryByText(/isn't shared by anyone yet/)).not.toBeInTheDocument()
  })

  it('excludes set-aside unassigned items from unassigned totals and shows count for 3 items', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Party' },
      items: [
        makeItem({ id: 'it-1', name: 'Pizza', unit_price: 20, total_price: 20, memberIds: ['m-alice', 'm-bob'] }),
        makeItem({ id: 'it-2', name: 'Soda', unit_price: 6, total_price: 6, memberIds: ['m-bob', 'm-carl'] }),
        makeItem({ id: 'it-3', name: 'Mystery', unit_price: 4, total_price: 4, memberIds: [] }),
      ],
    })
    renderBill()

    await screen.findByText(/€4\.00 isn't shared by anyone yet\./)
    await openEdit(user)
    await user.click(screen.getByRole('button', { name: 'Split the total' }))

    await waitFor(() => {
      expect(screen.getByText('One amount, 3 items kept aside')).toBeInTheDocument()
    })
    expect(screen.queryByText(/isn't shared by anyone yet/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => {
      expect(screen.getByText('One amount. Its 3 items are kept aside.')).toBeInTheDocument()
    })
    expect(screen.queryByText(/isn't shared by anyone yet/)).not.toBeInTheDocument()
  })

  it('brings set-aside items back via bring_items_back as they were, for anyone in the group', async () => {
    const user = userEvent.setup()
    // Bill paid by Bob (signed-in user is Alice)
    resetDb({
      bill: { title: 'Dinner', paid_by: 'm-bob' },
      categories: [
        { id: 'c1', name: 'Groceries', color: 'green' },
        { id: 'c2', name: 'Drinks', color: 'blue' },
      ],
      items: [
        {
          id: 'collapsed-1',
          bill_id: 'bill-1',
          name: 'Dinner',
          unit_price: 11,
          quantity: '1',
          total_price: 11,
          category_id: null,
          item_shares: [
            { item_id: 'collapsed-1', member_id: 'm-alice', shares: 1 },
            { item_id: 'collapsed-1', member_id: 'm-bob', shares: 1 },
          ],
          set_aside: [
            {
              name: 'Apples',
              unit_price: 0.33,
              quantity: '3',
              total_price: 1,
              category_id: 'c1',
              shares: [{ member_id: 'm-alice', shares: 1 }],
            },
            {
              name: 'Craft Beer',
              unit_price: 5,
              quantity: '2',
              total_price: 10,
              category_id: 'c2',
              shares: [
                { member_id: 'm-bob', shares: 1 },
                { member_id: 'm-carl', shares: 2 },
              ],
            },
          ],
        },
      ],
    })
    renderBill()

    await screen.findByText('One amount. Its 2 items are kept aside.')
    await openEdit(user)
    await user.click(screen.getByRole('button', { name: 'Split by item' }))

    await waitFor(() => {
      expect(rpcCalls).toContainEqual({
        fn: 'bring_items_back',
        args: { target_item_id: 'collapsed-1' },
      })
    })
    await waitFor(() => {
      expect(screen.getByText('Apples')).toBeInTheDocument()
      expect(screen.getByText('Craft Beer')).toBeInTheDocument()
    })
    expect(screen.queryByText(/kept aside/i)).not.toBeInTheDocument()

    // Check preserved prices, quantities, categories, and uneven shares
    const apples = db.items.find((it) => it.name === 'Apples')
    const beer = db.items.find((it) => it.name === 'Craft Beer')
    expect(apples.total_price).toBe(1)
    expect(String(apples.quantity)).toBe('3')
    expect(apples.category_id).toBe('c1')
    expect(apples.item_shares.map((s) => ({ m: s.member_id, s: s.shares }))).toEqual([
      { m: 'm-alice', s: 1 },
    ])
    expect(beer.category_id).toBe('c2')
    expect(beer.item_shares.map((s) => ({ m: s.member_id, s: s.shares }))).toEqual([
      { m: 'm-bob', s: 1 },
      { m: 'm-carl', s: 2 },
    ])
  })

  it('shows how far restored items are from the amount if it was changed meanwhile (under and over)', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Shop' },
      items: [
        {
          id: 'collapsed-1',
          bill_id: 'bill-1',
          name: 'Shop',
          unit_price: 48,
          quantity: '1',
          total_price: 48,
          category_id: null,
          item_shares: [{ item_id: 'collapsed-1', member_id: 'm-alice', shares: 1 }],
          set_aside: [
            {
              name: 'Bread',
              unit_price: 17.7,
              quantity: '1',
              total_price: 17.7,
              category_id: null,
              shares: [{ member_id: 'm-alice', shares: 1 }],
            },
            {
              name: 'Cheese',
              unit_price: 10,
              quantity: '1',
              total_price: 10,
              category_id: null,
              shares: [{ member_id: 'm-alice', shares: 1 }],
            },
          ],
        },
      ],
    })
    const { unmount } = renderBill()

    await openEdit(user)
    await user.click(screen.getByRole('button', { name: 'Split by item' }))
    await waitFor(() => {
      expect(screen.getByText('€20.30 of the €48.00 you typed is still to add.')).toBeInTheDocument()
    })
    unmount()

    // Over case
    clearAllLruCaches()
    if (typeof billViewCache?.clear === 'function') billViewCache.clear()
    resetDb({
      bill: { title: 'Shop' },
      items: [
        {
          id: 'collapsed-2',
          bill_id: 'bill-1',
          name: 'Shop',
          unit_price: 28,
          quantity: '1',
          total_price: 28,
          category_id: null,
          item_shares: [{ item_id: 'collapsed-2', member_id: 'm-alice', shares: 1 }],
          set_aside: [
            {
              name: 'Bread',
              unit_price: 20,
              quantity: '1',
              total_price: 20,
              category_id: null,
              shares: [{ member_id: 'm-alice', shares: 1 }],
            },
            {
              name: 'Cheese',
              unit_price: 10,
              quantity: '1',
              total_price: 10,
              category_id: null,
              shares: [{ member_id: 'm-alice', shares: 1 }],
            },
          ],
        },
      ],
    })
    renderBill()

    await openEdit(user)
    await user.click(screen.getByRole('button', { name: 'Split by item' }))
    await waitFor(() => {
      expect(screen.getByText('€2.00 more than the €28.00 you typed.')).toBeInTheDocument()
    })
  })

  it('leaves out a category that was deleted meanwhile when bringing items back', async () => {
    const user = userEvent.setup()
    resetDb({
      categories: [{ id: 'c1', name: 'Groceries', color: 'green' }],
      items: [
        {
          id: 'collapsed-1',
          bill_id: 'bill-1',
          name: 'Dinner',
          unit_price: 20,
          quantity: '1',
          total_price: 20,
          category_id: null,
          item_shares: [{ item_id: 'collapsed-1', member_id: 'm-alice', shares: 1 }],
          set_aside: [
            {
              name: 'Cake',
              unit_price: 12,
              quantity: '1',
              total_price: 12,
              category_id: 'c-deleted',
              shares: [{ member_id: 'm-alice', shares: 1 }],
            },
            {
              name: 'Tea',
              unit_price: 8,
              quantity: '1',
              total_price: 8,
              category_id: 'c1',
              shares: [{ member_id: 'm-alice', shares: 1 }],
            },
          ],
        },
      ],
    })
    renderBill()

    await openEdit(user)
    await user.click(screen.getByRole('button', { name: 'Split by item' }))

    await waitFor(() => {
      expect(screen.getByText('Cake')).toBeInTheDocument()
    })
    const cake = db.items.find((it) => it.name === 'Cake')
    const tea = db.items.find((it) => it.name === 'Tea')
    expect(cake.category_id).toBeNull()
    expect(tea.category_id).toBe('c1')
  })

  it('brings set-aside items back and joins them when an item is added meanwhile', async () => {
    const user = userEvent.setup()
    resetDb({
      items: [makeItem({ id: 'it-1', name: 'Soup', unit_price: 10, total_price: 10 })],
    })
    renderBill()

    // Open New item drawer before another device collapses the bill
    await openAdd(user)
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Item'), 'Bread')
    await user.type(within(dialog).getByLabelText('Price'), '5')

    // Meanwhile someone else sets 2 items aside
    db.items = [
      {
        id: 'collapsed-live',
        bill_id: 'bill-1',
        name: 'Dinner',
        unit_price: 30,
        quantity: '1',
        total_price: 30,
        category_id: null,
        item_shares: [
          { item_id: 'collapsed-live', member_id: 'm-alice', shares: 1 },
          { item_id: 'collapsed-live', member_id: 'm-bob', shares: 1 },
        ],
        set_aside: [
          {
            name: 'Pasta',
            unit_price: 20,
            quantity: '1',
            total_price: 20,
            category_id: null,
            shares: [{ member_id: 'm-alice', shares: 1 }],
          },
          {
            name: 'Wine',
            unit_price: 10,
            quantity: '1',
            total_price: 10,
            category_id: null,
            shares: [{ member_id: 'm-bob', shares: 1 }],
          },
        ],
      },
    ]
    await emitChange('items', { eventType: 'INSERT', newRow: db.items[0] })
    await emitChange('items', { eventType: 'DELETE', oldRow: { id: 'it-1', bill_id: 'bill-1' } })

    await user.click(within(dialog).getByRole('button', { name: /^Add ·/i }))

    await waitFor(() => {
      expect(rpcCalls).toContainEqual({
        fn: 'bring_items_back',
        args: { target_item_id: 'collapsed-live' },
      })
    })
    await waitFor(() => {
      expect(db.items.map((it) => it.name).sort()).toEqual(['Bread', 'Pasta', 'Wine'])
    })
    expect(screen.getByText('Bread')).toBeInTheDocument()
    expect(screen.getByText('Pasta')).toBeInTheDocument()
    expect(screen.getByText('Wine')).toBeInTheDocument()
  })

  it('changes nothing and shows a message when set_items_aside fails', async () => {
    const user = userEvent.setup()
    resetDb({
      items: [
        makeItem({ id: 'it-1', name: 'Pasta', unit_price: 20, total_price: 20 }),
        makeItem({ id: 'it-2', name: 'Wine', unit_price: 10, total_price: 10 }),
      ],
    })
    renderBill()

    await openEdit(user)
    db.fail.set_items_aside = 'Could not collapse items'
    await user.click(screen.getByRole('button', { name: 'Split the total' }))

    await waitFor(() => {
      expect(findFailureMessage()).toBeTruthy()
    })
    expect(db.items.map((it) => it.name).sort()).toEqual(['Pasta', 'Wine'])
    expect(screen.getByText('Pasta')).toBeInTheDocument()
    expect(screen.getByText('Wine')).toBeInTheDocument()
  })

  it('changes nothing and shows a message when bring_items_back fails', async () => {
    const user = userEvent.setup()
    resetDb({
      items: [
        {
          id: 'collapsed-1',
          bill_id: 'bill-1',
          name: 'Dinner',
          unit_price: 30,
          quantity: '1',
          total_price: 30,
          category_id: null,
          item_shares: [{ item_id: 'collapsed-1', member_id: 'm-alice', shares: 1 }],
          set_aside: [
            { name: 'Pasta', unit_price: 20, quantity: '1', total_price: 20, category_id: null, shares: [] },
            { name: 'Wine', unit_price: 10, quantity: '1', total_price: 10, category_id: null, shares: [] },
          ],
        },
      ],
    })
    renderBill()

    await openEdit(user)
    db.fail.bring_items_back = 'Could not restore items'
    await user.click(screen.getByRole('button', { name: 'Split by item' }))

    await waitFor(() => {
      expect(findFailureMessage()).toBeTruthy()
    })
    expect(db.items).toHaveLength(1)
    expect(db.items[0].set_aside).toHaveLength(2)
    expect(screen.getByText('One amount, 2 items kept aside')).toBeInTheDocument()
  })

  it('changes nothing and shows a message when bring_items_back fails while adding an item meanwhile', async () => {
    const user = userEvent.setup()
    resetDb({
      items: [makeItem({ id: 'it-1', name: 'Soup', unit_price: 10, total_price: 10 })],
    })
    renderBill()

    await openAdd(user)
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Item'), 'Bread')
    await user.type(within(dialog).getByLabelText('Price'), '5')

    db.items = [
      {
        id: 'collapsed-live',
        bill_id: 'bill-1',
        name: 'Dinner',
        unit_price: 30,
        quantity: '1',
        total_price: 30,
        category_id: null,
        item_shares: [{ item_id: 'collapsed-live', member_id: 'm-alice', shares: 1 }],
        set_aside: [
          { name: 'Pasta', unit_price: 20, quantity: '1', total_price: 20, category_id: null, shares: [{ member_id: 'm-alice', shares: 1 }] },
          { name: 'Wine', unit_price: 10, quantity: '1', total_price: 10, category_id: null, shares: [{ member_id: 'm-alice', shares: 1 }] },
        ],
      },
    ]
    await emitChange('items', { eventType: 'INSERT', newRow: db.items[0] })
    await emitChange('items', { eventType: 'DELETE', oldRow: { id: 'it-1', bill_id: 'bill-1' } })

    db.fail.bring_items_back = 'Could not restore items'
    await user.click(within(dialog).getByRole('button', { name: /^Add ·/i }))

    await waitFor(() => {
      expect(findFailureMessage()).toBeTruthy()
    })
    expect(db.items).toHaveLength(1)
    expect(db.items[0].id).toBe('collapsed-live')
    expect(db.items[0].set_aside).toHaveLength(2)
  })

  it('handles idempotent set_items_aside cleanly when someone else already collapsed the bill', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Dinner' },
      items: [
        makeItem({ id: 'it-1', name: 'Pasta', unit_price: 20, total_price: 20 }),
        makeItem({ id: 'it-2', name: 'Wine', unit_price: 10, total_price: 10 }),
      ],
    })
    renderBill()

    await openEdit(user)
    db.beforeRpc = ({ fn }) => {
      if (fn === 'set_items_aside') {
        db.items = [
          {
            id: 'already-collapsed',
            bill_id: 'bill-1',
            name: 'Dinner',
            unit_price: 30,
            quantity: '1',
            total_price: 30,
            category_id: null,
            item_shares: [{ item_id: 'already-collapsed', member_id: 'm-alice', shares: 1 }],
            set_aside: [
              { name: 'Pasta', unit_price: 20, quantity: '1', total_price: 20, category_id: null, shares: [{ member_id: 'm-alice', shares: 1 }] },
              { name: 'Wine', unit_price: 10, quantity: '1', total_price: 10, category_id: null, shares: [{ member_id: 'm-alice', shares: 1 }] },
            ],
          },
        ]
      }
    }

    await user.click(screen.getByRole('button', { name: 'Split the total' }))
    await waitFor(() => {
      expect(screen.getByText('One amount, 2 items kept aside')).toBeInTheDocument()
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('handles idempotent bring_items_back cleanly when someone else already brought items back', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Dinner' },
      items: [
        {
          id: 'collapsed-1',
          bill_id: 'bill-1',
          name: 'Dinner',
          unit_price: 30,
          quantity: '1',
          total_price: 30,
          category_id: null,
          item_shares: [{ item_id: 'collapsed-1', member_id: 'm-alice', shares: 1 }],
          set_aside: [
            { name: 'Pasta', unit_price: 20, quantity: '1', total_price: 20, category_id: null, shares: [{ member_id: 'm-alice', shares: 1 }] },
            { name: 'Wine', unit_price: 10, quantity: '1', total_price: 10, category_id: null, shares: [{ member_id: 'm-alice', shares: 1 }] },
          ],
        },
      ],
    })
    renderBill()

    await openEdit(user)
    db.beforeRpc = ({ fn }) => {
      if (fn === 'bring_items_back') {
        db.items = [
          makeItem({ id: 'restored-1', name: 'Pasta', unit_price: 20, total_price: 20 }),
          makeItem({ id: 'restored-2', name: 'Wine', unit_price: 10, total_price: 10 }),
        ]
      }
    }

    await user.click(screen.getByRole('button', { name: 'Split by item' }))
    await waitFor(() => {
      expect(screen.getByText('Pasta')).toBeInTheDocument()
      expect(screen.getByText('Wine')).toBeInTheDocument()
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText(/kept aside/i)).not.toBeInTheDocument()
  })
})

describe('BillView — point 31 (scanning a receipt onto a bill of one amount)', () => {
  const RECEIPT_ITEMS = [
    { name: 'Milk', unit_price: 3.5, quantity: 1, total_price: 3.5 },
    { name: 'Cheese', unit_price: 6.5, quantity: 1, total_price: 6.5 },
  ]

  it('asks "Use the receipt instead of €48.00?" and replaces the amount on "Use the receipt"', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Weekend Shop' },
      items: [makeItem({ id: 'it-1', name: 'Weekend Shop', unit_price: 48, total_price: 48 })],
    })
    renderBill()

    await openEdit(user)
    await scanOnto(user, RECEIPT_ITEMS)

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Use the receipt instead of €48.00?')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Use the receipt' }))

    await waitFor(() => {
      expect(db.items.map((it) => it.name).sort()).toEqual(['Cheese', 'Milk'])
    })
    expect(screen.getByText('Milk')).toBeInTheDocument()
    expect(screen.getByText('Cheese')).toBeInTheDocument()
    expect(screen.getByText('€10.00')).toBeInTheDocument()
  })

  it('keeps the original €48.00 amount and shows a message when "Use the receipt" fails (insert fails)', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Groceries' },
      items: [makeItem({ id: 'it-1', name: 'Groceries', unit_price: 48, total_price: 48 })],
    })
    renderBill()

    await openEdit(user)
    await scanOnto(user, RECEIPT_ITEMS)
    const dialog = await screen.findByRole('dialog')

    db.fail['insert items'] = 'Could not save receipt items'
    await user.click(within(dialog).getByRole('button', { name: 'Use the receipt' }))

    await waitFor(() => {
      expect(findFailureMessage()).toBeTruthy()
    })
    expect(db.items).toHaveLength(1)
    expect(db.items[0].id).toBe('it-1')
    expect(db.items[0].total_price).toBe(48)
  })

  it('keeps the original €48.00 amount and shows a message when "Use the receipt" fails (delete fails)', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Groceries' },
      items: [makeItem({ id: 'it-1', name: 'Groceries', unit_price: 48, total_price: 48 })],
    })
    renderBill()

    await openEdit(user)
    await scanOnto(user, RECEIPT_ITEMS)
    const dialog = await screen.findByRole('dialog')

    db.fail['delete items'] = 'Could not remove old amount'
    await user.click(within(dialog).getByRole('button', { name: 'Use the receipt' }))

    await waitFor(() => {
      expect(findFailureMessage()).toBeTruthy()
    })
    expect(db.items).toHaveLength(1)
    expect(db.items[0].id).toBe('it-1')
    expect(db.items[0].total_price).toBe(48)
  })

  it('adds receipt items alongside the existing amount on "Keep both"', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Market' },
      items: [makeItem({ id: 'it-1', name: 'Market', unit_price: 48, total_price: 48 })],
    })
    renderBill()

    await openEdit(user)
    await scanOnto(user, RECEIPT_ITEMS)

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Use the receipt instead of €48.00?')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Keep both' }))

    await waitFor(() => {
      expect(db.items.map((it) => it.name).sort()).toEqual(['Cheese', 'Market', 'Milk'])
    })
    expect(screen.getByText('€58.00')).toBeInTheDocument()
  })

  it('leaves the bill unchanged and shows a message when "Keep both" fails', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Market' },
      items: [makeItem({ id: 'it-1', name: 'Market', unit_price: 48, total_price: 48 })],
    })
    renderBill()

    await openEdit(user)
    await scanOnto(user, RECEIPT_ITEMS)
    const dialog = await screen.findByRole('dialog')

    db.fail['insert items'] = 'Insert failed'
    await user.click(within(dialog).getByRole('button', { name: 'Keep both' }))

    await waitFor(() => {
      expect(findFailureMessage()).toBeTruthy()
    })
    expect(db.items).toHaveLength(1)
    expect(db.items[0].total_price).toBe(48)
  })

  it('still asks after switching to "Split by item" while the single amount is still all there is', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Groceries' },
      items: [makeItem({ id: 'it-1', name: 'Groceries', unit_price: 48, total_price: 48 })],
    })
    renderBill()

    await openEdit(user)
    await user.click(screen.getByRole('button', { name: 'Split by item' }))
    await scanOnto(user, RECEIPT_ITEMS)

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Use the receipt instead of €48.00?')).toBeInTheDocument()
  })

  it('mentions set-aside items in the question and removes them too on "Use the receipt"', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Groceries' },
      items: [
        {
          id: 'collapsed-1',
          bill_id: 'bill-1',
          name: 'Groceries',
          unit_price: 48,
          quantity: '1',
          total_price: 48,
          category_id: null,
          item_shares: [{ item_id: 'collapsed-1', member_id: 'm-alice', shares: 1 }],
          set_aside: [
            { name: 'Old Pasta', unit_price: 20, quantity: '1', total_price: 20, category_id: null, shares: [{ member_id: 'm-alice', shares: 1 }] },
            { name: 'Old Wine', unit_price: 28, quantity: '1', total_price: 28, category_id: null, shares: [{ member_id: 'm-bob', shares: 1 }] },
          ],
        },
      ],
    })
    renderBill()

    await openEdit(user)
    await scanOnto(user, RECEIPT_ITEMS)

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Use the receipt instead of €48\.00\?/)).toBeInTheDocument()
    expect(within(dialog).getByText(/2 items.*(kept aside|set aside)/i)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Use the receipt' }))

    await waitFor(() => {
      expect(db.items.map((it) => it.name).sort()).toEqual(['Cheese', 'Milk'])
    })
    expect(db.items.every((it) => !it.set_aside || it.set_aside.length === 0)).toBe(true)
    expect(screen.getByText('€10.00')).toBeInTheDocument()
  })

  it('brings set-aside items back beside the receipt items on "Keep both"', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Groceries' },
      items: [
        {
          id: 'collapsed-1',
          bill_id: 'bill-1',
          name: 'Groceries',
          unit_price: 48,
          quantity: '1',
          total_price: 48,
          category_id: null,
          item_shares: [{ item_id: 'collapsed-1', member_id: 'm-alice', shares: 1 }],
          set_aside: [
            { name: 'Old Pasta', unit_price: 20, quantity: '1', total_price: 20, category_id: null, shares: [{ member_id: 'm-alice', shares: 1 }] },
            { name: 'Old Wine', unit_price: 28, quantity: '1', total_price: 28, category_id: null, shares: [{ member_id: 'm-bob', shares: 1 }] },
          ],
        },
      ],
    })
    renderBill()

    await openEdit(user)
    await scanOnto(user, RECEIPT_ITEMS)

    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Keep both' }))

    await waitFor(() => {
      expect(rpcCalls).toContainEqual({
        fn: 'bring_items_back',
        args: { target_item_id: 'collapsed-1' },
      })
    })
    await waitFor(() => {
      expect(db.items.map((it) => it.name).sort()).toEqual(['Cheese', 'Milk', 'Old Pasta', 'Old Wine'])
    })
    expect(screen.getByText('€58.00')).toBeInTheDocument()
  })

  it('leaves the collapsed bill intact on "Keep both" when bring_items_back fails', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Groceries' },
      items: [
        {
          id: 'collapsed-1',
          bill_id: 'bill-1',
          name: 'Groceries',
          unit_price: 48,
          quantity: '1',
          total_price: 48,
          category_id: null,
          item_shares: [{ item_id: 'collapsed-1', member_id: 'm-alice', shares: 1 }],
          set_aside: [
            { name: 'Old Pasta', unit_price: 20, quantity: '1', total_price: 20, category_id: null, shares: [{ member_id: 'm-alice', shares: 1 }] },
            { name: 'Old Wine', unit_price: 28, quantity: '1', total_price: 28, category_id: null, shares: [{ member_id: 'm-bob', shares: 1 }] },
          ],
        },
      ],
    })
    renderBill()

    await openEdit(user)
    await scanOnto(user, RECEIPT_ITEMS)
    const dialog = await screen.findByRole('dialog')

    db.fail.bring_items_back = 'Could not restore kept-aside items'
    await user.click(within(dialog).getByRole('button', { name: 'Keep both' }))

    await waitFor(() => {
      expect(findFailureMessage()).toBeTruthy()
    })
    expect(db.items).toHaveLength(1)
    expect(db.items[0].id).toBe('collapsed-1')
    expect(db.items[0].set_aside).toHaveLength(2)
  })

  it('leaves the collapsed bill intact on "Use the receipt" when insert or delete fails', async () => {
    const user = userEvent.setup()
    const collapsed = () => ({
      id: 'collapsed-1',
      bill_id: 'bill-1',
      name: 'Groceries',
      unit_price: 48,
      quantity: '1',
      total_price: 48,
      category_id: null,
      item_shares: [{ item_id: 'collapsed-1', member_id: 'm-alice', shares: 1 }],
      set_aside: [
        { name: 'Old Pasta', unit_price: 20, quantity: '1', total_price: 20, category_id: null, shares: [{ member_id: 'm-alice', shares: 1 }] },
        { name: 'Old Wine', unit_price: 28, quantity: '1', total_price: 28, category_id: null, shares: [{ member_id: 'm-bob', shares: 1 }] },
      ],
    })

    // insert fails
    resetDb({ bill: { title: 'Groceries' }, items: [collapsed()] })
    const { unmount } = renderBill()
    await openEdit(user)
    await scanOnto(user, RECEIPT_ITEMS)
    let dialog = await screen.findByRole('dialog')
    db.fail['insert items'] = 'Insert failed'
    await user.click(within(dialog).getByRole('button', { name: 'Use the receipt' }))
    await waitFor(() => {
      expect(findFailureMessage()).toBeTruthy()
    })
    expect(db.items).toHaveLength(1)
    expect(db.items[0].set_aside).toHaveLength(2)
    unmount()

    // delete fails
    clearAllLruCaches()
    if (typeof billViewCache?.clear === 'function') billViewCache.clear()
    resetDb({ bill: { title: 'Groceries' }, items: [collapsed()] })
    renderBill()
    await openEdit(user)
    await scanOnto(user, RECEIPT_ITEMS)
    dialog = await screen.findByRole('dialog')
    db.fail['delete items'] = 'Delete failed'
    await user.click(within(dialog).getByRole('button', { name: 'Use the receipt' }))
    await waitFor(() => {
      expect(findFailureMessage()).toBeTruthy()
    })
    expect(db.items).toHaveLength(1)
    expect(db.items[0].set_aside).toHaveLength(2)
  })
})

describe('BillView — refunds (minus before symbol, no minus on rounded zero)', () => {
  it('shows minus before the currency symbol everywhere on a refunded bill (-€10.00 paid by Alice, -€5.00 each)', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: { title: 'Store Refund', paid_by: 'm-alice' },
      items: [
        makeItem({
          id: 'it-1',
          name: 'Store Refund',
          unit_price: -10,
          total_price: -10,
          memberIds: ['m-alice', 'm-bob'],
        }),
      ],
    })
    renderBill()

    await screen.findByText('Store Refund')
    await screen.findByText('-€10.00')

    expect(screen.getAllByText('-€5.00').length).toBeGreaterThanOrEqual(2)
    expect(document.body.textContent).not.toMatch(/€-/)

    // Inspect tapping a person for their part
    await user.click(screen.getByRole('button', { name: /Bob/i }))
    await waitFor(() => {
      expect(screen.getByText(/Bob's part, of -€10\.00/)).toBeInTheDocument()
    })
    expect(document.body.textContent).not.toMatch(/€-/)
  })

  it('shows no minus sign for amounts that round to zero (€0.00, never -€0.00)', async () => {
    resetDb({
      bill: { title: 'Tiny Adjustment', paid_by: 'm-alice' },
      items: [
        makeItem({
          id: 'it-1',
          name: 'Rounding credit',
          unit_price: -0.004,
          total_price: -0.004,
          memberIds: ['m-alice', 'm-bob'],
        }),
      ],
    })
    renderBill()

    await screen.findByRole('heading', { name: 'Tiny Adjustment' })
    await waitFor(() => {
      expect(screen.getAllByText('€0.00').length).toBeGreaterThan(0)
    })
    expect(document.body.textContent).not.toMatch(/-€0\.00/)
    expect(document.body.textContent).not.toMatch(/€-/)
  })

  it('shows minus before the symbol for multiple payers splitting a refund', async () => {
    const user = userEvent.setup()
    resetDb({
      bill: {
        title: 'Refund Split',
        paid_by: null,
        bill_payers: [
          { bill_id: 'bill-1', member_id: 'm-alice', amount: -5 },
          { bill_id: 'bill-1', member_id: 'm-bob', amount: -5 },
        ],
      },
      items: [
        makeItem({
          id: 'it-1',
          name: 'Refund Split',
          unit_price: -10,
          total_price: -10,
          memberIds: ['m-alice', 'm-bob'],
        }),
      ],
    })
    renderBill()

    await screen.findByText('Refund Split')
    await screen.findByText('-€10.00')
    expect(document.body.textContent).not.toMatch(/€-/)

    await openEdit(user)
    await user.click(screen.getByRole('button', { name: /Paid by/i }))
    await screen.findByRole('dialog')
    expect(document.body.textContent).not.toMatch(/€-/)
    expect(document.body.textContent).toContain('-€5.00')
  })
})
