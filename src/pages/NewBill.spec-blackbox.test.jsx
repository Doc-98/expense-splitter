import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { groupViewCache } from '../lib/groupViewCache'
import { clearCachedPersonalGroupId, setCachedPersonalGroupId } from '../lib/personalGroupCache'
import { setReceiptSettings } from '../lib/receiptSettings'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { clearAllOfflineData, readOutboxEntries, setActiveOfflineUser } from '../lib/offlineDb'
import { clearOutboxMemoryState } from '../lib/offlineOutbox'
import NewBill from './NewBill'

const { mockFrom, mockRpc, mockChannel, mockRemoveChannel, mockFetchAllGroupMembers } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
}))

vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: mockFrom,
    rpc: mockRpc,
    channel: mockChannel,
    removeChannel: mockRemoveChannel,
    auth: {
      signOut: () => Promise.resolve({ error: null }),
    },
  },
}))

const TEST_USER = { id: 'user-me', email: 'alice@example.com' }

const GROUP_BEACH = { id: 'group-1', name: 'Beach Trip', is_personal: false, admin_id: 'm-alice', invite_code: 'beach' }
const GROUP_HOME = { id: 'group-2', name: 'Flat 3B', is_personal: false, admin_id: 'm-home-alice', invite_code: 'home' }
const GROUP_PERSONAL = { id: 'personal-1', name: 'Personal', is_personal: true, admin_id: 'm-pers-alice', invite_code: 'p1' }

const RAW_MEMBERS = [
  { id: 'm-alice', group_id: 'group-1', user_id: 'user-me', name: 'Alice', active: true, avatar_icon: null, is_guest: false },
  { id: 'm-bob', group_id: 'group-1', user_id: 'user-bob', name: 'Bob', active: true, avatar_icon: null, is_guest: false },
  { id: 'm-home-alice', group_id: 'group-2', user_id: 'user-me', name: 'Alice', active: true, avatar_icon: null, is_guest: false },
  { id: 'm-home-carol', group_id: 'group-2', user_id: 'user-carol', name: 'Carol', active: true, avatar_icon: null, is_guest: false },
  { id: 'm-pers-alice', group_id: 'personal-1', user_id: 'user-me', name: 'Alice', active: true, avatar_icon: null, is_guest: false },
]

const RAW_CATEGORIES = [
  { id: 'cat-food', group_id: 'group-1', name: 'Groceries', color: '#359E59' },
  { id: 'cat-home-bills', group_id: 'group-2', name: 'Utilities', color: '#2384D8' },
  { id: 'cat-pers-misc', group_id: 'personal-1', name: 'Health', color: '#A52030' },
]

const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
const originalIndexedDb = globalThis.indexedDB
const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL

let db
let nextId
let tableHooks
let fetchMock

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
}

function makeDb() {
  return {
    groups: [GROUP_BEACH, GROUP_HOME, GROUP_PERSONAL],
    group_members: [...RAW_MEMBERS],
    categories: [...RAW_CATEGORIES],
    bills: [],
    items: [],
    item_shares: [],
    bill_payers: [],
    payments: [],
    recurring_bills: [],
  }
}

function tableChain(table) {
  let filters = []
  let op = 'select'
  let payload = null
  let single = false

  const matchRows = () =>
    (db[table] || []).filter((row) => filters.every(([fn]) => fn(row)))

  const execute = async () => {
    const hook = tableHooks[table]?.[op]
    if (hook) {
      const overridden = await hook(payload, filters, db)
      if (overridden !== undefined) return overridden
    }

    if (op === 'select') {
      const rows = matchRows()
      if (single) {
        return { data: rows[0] ?? null, error: rows[0] ? null : { code: 'PGRST116', message: 'Not found' } }
      }
      return { data: rows, error: null }
    }

    if (op === 'insert') {
      const list = Array.isArray(payload) ? payload : [payload]
      const inserted = list.map((item) => {
        const row = { id: item.id ?? `${table}-${++nextId}`, created_at: new Date().toISOString(), ...item }
        db[table] = db[table] || []
        db[table].push(row)
        return row
      })
      if (single) return { data: inserted[0], error: null }
      return { data: Array.isArray(payload) ? inserted : inserted[0], error: null }
    }

    if (op === 'update') {
      const matched = matchRows()
      const updated = matched.map((row) => Object.assign(row, payload))
      return { data: single ? (updated[0] ?? null) : updated, error: null }
    }

    if (op === 'delete') {
      const matched = new Set(matchRows())
      db[table] = (db[table] || []).filter((row) => !matched.has(row))
      return { data: [...matched], error: null }
    }

    return { data: [], error: null }
  }

  const chain = {
    select: () => chain,
    insert: (rows) => {
      op = 'insert'
      payload = rows
      return chain
    },
    update: (patch) => {
      op = 'update'
      payload = patch
      return chain
    },
    delete: () => {
      op = 'delete'
      return chain
    },
    eq: (col, val) => {
      filters.push([(row) => row[col] === val, col, val])
      return chain
    },
    in: (col, vals) => {
      filters.push([(row) => vals.includes(row[col]), col, vals])
      return chain
    },
    order: () => chain,
    limit: () => chain,
    single: () => {
      single = true
      return execute()
    },
    maybeSingle: () => {
      single = true
      return execute()
    },
    then: (onFulfilled, onRejected) => execute().then(onFulfilled, onRejected),
  }
  return chain
}

function Where() {
  const loc = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <div data-testid="where">{loc.pathname}</div>
      <button type="button" data-testid="history-back" onClick={() => navigate(-1)}>
        Back
      </button>
    </>
  )
}

function renderNewBill(initialEntries = ['/bills/new']) {
  return render(
    <CurrencyProvider>
      <AuthContext.Provider
        value={{ session: { user: TEST_USER }, user: TEST_USER, displayName: 'Alice', setDisplayName: vi.fn() }}
      >
        <MemoryRouter initialEntries={initialEntries} initialIndex={initialEntries.length - 1}>
          <Where />
          <Routes>
            <Route path="/" element={<div>Groups home</div>} />
            <Route path="/bills/new" element={<NewBill />} />
            <Route path="/groups/:groupId" element={<div>Group page</div>} />
            <Route path="/groups/:groupId/bills/new" element={<NewBill />} />
            <Route path="/groups/:groupId/bills/:billId" element={<div>Saved bill page</div>} />
            <Route path="/settings" element={<div>Settings page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </CurrencyProvider>
  )
}

function findGroupTrigger() {
  return (
    screen.queryByRole('button', { name: /^Group\b/i }) ||
    screen.queryByLabelText(/^Group$/i) ||
    screen.getByText('Group').closest('button')
  )
}

beforeEach(() => {
  db = makeDb()
  nextId = 0
  tableHooks = {}
  localStorage.clear()
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser(TEST_USER.id)
  clearOutboxMemoryState()
  clearAllLruCaches()
  clearCachedPersonalGroupId()
  setOnline(true)

  URL.createObjectURL = vi.fn(() => 'blob:mock-receipt')
  URL.revokeObjectURL = vi.fn()

  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'error').mockImplementation(() => {})

  mockFrom.mockReset().mockImplementation(tableChain)
  mockFetchAllGroupMembers.mockReset().mockImplementation(async (gId) =>
    RAW_MEMBERS.filter((m) => m.group_id === gId).map((m) => ({
      id: m.id,
      userId: m.user_id,
      name: m.name,
      active: m.active,
      avatarIcon: m.avatar_icon,
      isGuest: m.is_guest,
    }))
  )
  mockRpc.mockReset().mockImplementation((fn) => {
    if (fn === 'get_or_create_personal_group') return Promise.resolve({ data: 'personal-1', error: null })
    if (fn === 'get_group_bills') return Promise.resolve({ data: [], error: null })
    if (fn === 'get_group_balances') return Promise.resolve({ data: [], error: null })
    return Promise.resolve({ data: [], error: null })
  })
  mockChannel.mockReset().mockImplementation(() => {
    const ch = { on: () => ch, subscribe: (cb) => (cb?.('SUBSCRIBED'), ch) }
    return ch
  })
  mockRemoveChannel.mockReset()
})

afterEach(async () => {
  cleanup()
  await clearAllOfflineData()
  clearOutboxMemoryState()
  setActiveOfflineUser(null)
  globalThis.indexedDB = originalIndexedDb
  URL.createObjectURL = originalCreateObjectURL
  URL.revokeObjectURL = originalRevokeObjectURL
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  clearAllLruCaches()
  clearCachedPersonalGroupId()
})

function resetDraftIfShown() {
  const startOver = screen.queryByRole('button', { name: /Start over/i })
  if (startOver) fireEvent.click(startOver)
}

function saveButton() {
  return screen.getByRole('button', { name: /^Save bill\b/i })
}

describe('NewBill page (black-box)', () => {
  it('starts without a group from /bills/new, opens "Which group?" with Personal ("Just you"), and keeps Save bill disabled until group and name are set', async () => {
    const user = userEvent.setup({ delay: null })
    renderNewBill(['/bills/new'])
    resetDraftIfShown()

    const saveBtn = await screen.findByRole('button', { name: /^Save bill\b/i })
    expect(saveBtn).toBeDisabled()

    await user.type(screen.getByLabelText(/Bill name/i), 'Coffee')
    expect(saveBtn).toBeDisabled()

    await user.click(findGroupTrigger())
    const sheet = await screen.findByRole('dialog', { name: /Which group\?/i })
    expect(within(sheet).getByText('Beach Trip')).toBeInTheDocument()
    expect(within(sheet).getByText('Flat 3B')).toBeInTheDocument()
    expect(within(sheet).getByText('Personal')).toBeInTheDocument()
    expect(within(sheet).getByText(/Just you/i)).toBeInTheDocument()

    await user.click(within(sheet).getByText('Beach Trip'))
    await waitFor(() => expect(saveBtn).toBeEnabled())
    resetDraftIfShown()
  })

  it('preselects the group from /groups/:groupId/bills/new, defaults Paid by/Split with/Date, and resets them when changing groups', async () => {
    const user = userEvent.setup({ delay: null })
    renderNewBill(['/groups/group-1/bills/new'])
    resetDraftIfShown()

    expect(await screen.findByText('Beach Trip')).toBeInTheDocument()
    const dateBtn = screen.getByRole('button', { name: /Bill date/i })
    expect(dateBtn).toBeInTheDocument()
    expect(dateBtn.textContent.trim().length).toBeGreaterThan(0)

    await waitFor(() => expect(screen.getByLabelText(/Paid by/i)).toHaveValue('m-alice'))
    const splitGroup = screen.getByRole('group', { name: /Split with/i })
    expect(within(splitGroup).getByRole('button', { name: 'Alice' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(splitGroup).getByRole('button', { name: 'Bob' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText(/Category/i)).toBeInTheDocument()

    // Switch to Flat 3B
    await user.click(findGroupTrigger())
    const sheet = await screen.findByRole('dialog', { name: /Which group\?/i })
    await user.click(within(sheet).getByText('Flat 3B'))

    await waitFor(() => {
      const nextSplit = screen.getByRole('group', { name: /Split with/i })
      expect(within(nextSplit).getByRole('button', { name: 'Carol' })).toHaveAttribute('aria-pressed', 'true')
    })
    expect(screen.getByLabelText(/Paid by/i)).toHaveValue('m-home-alice')
    expect(screen.queryByRole('option', { name: 'Groceries' })).toBeNull()
    resetDraftIfShown()
  })

  it('omits Paid by and Split with for Personal group and allows saving', async () => {
    const user = userEvent.setup({ delay: null })
    renderNewBill(['/groups/personal-1/bills/new'])
    resetDraftIfShown()

    expect(await screen.findByText('Personal')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Paid by/i)).toBeNull()
    expect(screen.queryByRole('group', { name: /Split with/i })).toBeNull()

    await user.type(screen.getByLabelText(/Bill name/i), 'Book')
    await user.type(screen.getByLabelText(/Amount/i), '14.90')
    await user.click(saveButton())

    await waitFor(() => expect(db.bills).toHaveLength(1))
    expect(db.bills[0]).toMatchObject({ group_id: 'personal-1', title: 'Book' })
    expect(db.items).toHaveLength(1)
    expect(db.items[0].total_price).toBe(14.9)
  })

  it('evaluates amount expressions like 12+3,50, saves bill + item + shares, and replaces history so Back skips the new bill page', async () => {
    const user = userEvent.setup({ delay: null })
    renderNewBill(['/groups/group-1', '/groups/group-1/bills/new'])
    resetDraftIfShown()

    await screen.findByText('Beach Trip')
    await user.type(screen.getByLabelText(/Bill name/i), 'Supermarket')
    await user.type(screen.getByLabelText(/Amount/i), '12+3,50')
    await user.click(saveButton())

    await waitFor(() => expect(db.bills).toHaveLength(1))
    expect(screen.getByTestId('where').textContent).toBe(`/groups/group-1/bills/${db.bills[0].id}`)
    expect(db.bills[0].title).toBe('Supermarket')
    expect(db.items).toHaveLength(1)
    expect(db.items[0].total_price).toBe(15.5)
    expect(db.item_shares).toHaveLength(2)

    await user.click(screen.getByTestId('history-back'))
    expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1')
  })

  it('saves a bill with no items when Amount is blank or 0', async () => {
    const user = userEvent.setup({ delay: null })
    const blankView = renderNewBill(['/groups/group-1/bills/new'])
    resetDraftIfShown()
    await screen.findByText('Beach Trip')
    await user.type(screen.getByLabelText(/Bill name/i), 'Empty bill')
    await user.click(saveButton())
    await waitFor(() => expect(db.bills).toHaveLength(1))
    expect(db.items).toHaveLength(0)
    blankView.unmount()

    renderNewBill(['/groups/group-1/bills/new'])
    resetDraftIfShown()
    await screen.findByText('Beach Trip')
    await user.type(screen.getByLabelText(/Bill name/i), 'Zero bill')
    await user.type(screen.getByLabelText(/Amount/i), '0')
    await user.click(saveButton())
    await waitFor(() => expect(db.bills).toHaveLength(2))
    expect(db.items).toHaveLength(0)
  })

  it('warns when everyone is taken off the split and still allows saving', async () => {
    const user = userEvent.setup({ delay: null })
    renderNewBill(['/groups/group-1/bills/new'])
    resetDraftIfShown()

    await screen.findByText('Beach Trip')
    const splitGroup = await screen.findByRole('group', { name: /Split with/i })
    const aliceBtn = await within(splitGroup).findByRole('button', { name: 'Alice' })
    const bobBtn = within(splitGroup).getByRole('button', { name: 'Bob' })
    await user.click(aliceBtn)
    await user.click(bobBtn)
    expect(screen.getByText(/nobody|no one|no member|not split/i)).toBeInTheDocument()

    await user.type(screen.getByLabelText(/Bill name/i), 'Unassigned')
    await user.type(screen.getByLabelText(/Amount/i), '10')
    await user.click(saveButton())

    await waitFor(() => expect(db.bills).toHaveLength(1))
    expect(db.items).toHaveLength(1)
    expect(db.item_shares).toHaveLength(0)
  })

  it('creates only one bill on rapid double-tap of Save bill', async () => {
    let releaseBillInsert
    tableHooks.bills = {
      insert: (payload) =>
        new Promise((resolve) => {
          releaseBillInsert = () => {
            const row = { id: payload.id ?? 'bills-double-1', created_at: new Date().toISOString(), ...payload }
            db.bills.push(row)
            resolve({ data: row, error: null })
          }
        }),
    }

    const user = userEvent.setup({ delay: null })
    renderNewBill(['/groups/group-1/bills/new'])
    resetDraftIfShown()
    await screen.findByText('Beach Trip')
    await user.type(screen.getByLabelText(/Bill name/i), 'Dinner')
    const saveBtn = saveButton()

    act(() => {
      saveBtn.click()
      saveBtn.click()
    })
    await user.click(saveBtn)
    await act(async () => releaseBillInsert?.())

    await waitFor(() => expect(db.bills).toHaveLength(1))
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/groups/group-1/bills/${db.bills[0].id}`))
    expect(db.bills).toHaveLength(1)
  })

  it('cleans up partial failure when saving items fails, preserves input, and succeeds on retry with one bill', async () => {
    let failItems = true
    tableHooks.items = {
      insert: () => {
        if (failItems) {
          failItems = false
          return Promise.resolve({ data: null, error: { message: 'items insert failed' } })
        }
        return undefined
      },
    }

    const user = userEvent.setup({ delay: null })
    renderNewBill(['/groups/group-1/bills/new'])
    resetDraftIfShown()
    await screen.findByText('Beach Trip')
    await user.type(screen.getByLabelText(/Bill name/i), 'Hardware')
    await user.type(screen.getByLabelText(/Amount/i), '25')
    await user.click(saveButton())

    expect(await screen.findByText(/items insert failed/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Bill name/i)).toHaveValue('Hardware')
    expect(screen.getByLabelText(/Amount/i)).toHaveValue('25')
    expect(db.bills).toHaveLength(0)

    await user.click(saveButton())
    await waitFor(() => expect(db.bills).toHaveLength(1))
    expect(db.items).toHaveLength(1)
  })

  it('cancels immediately when blank, asks "Discard this bill?" when dirty, and keeps draft on leaving until Start over', async () => {
    const user = userEvent.setup({ delay: null })
    const cleanView = renderNewBill(['/groups/group-1', '/groups/group-1/bills/new'])
    resetDraftIfShown()
    await screen.findByText('Beach Trip')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText(/Discard this bill\?/i)).toBeNull()
    expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1')
    cleanView.unmount()

    const dirtyView = renderNewBill(['/groups/group-1', '/groups/group-1/bills/new'])
    resetDraftIfShown()
    await screen.findByText('Beach Trip')
    await user.type(screen.getByLabelText(/Bill name/i), 'Bakery')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText(/Discard this bill\?/i)).toBeInTheDocument()
    dirtyView.unmount()

    // Reopening the same route restores the in-memory draft with "Start over"
    renderNewBill(['/groups/group-1/bills/new'])
    expect(await screen.findByLabelText(/Bill name/i)).toHaveValue('Bakery')
    const startOverBtn = screen.getByRole('button', { name: /Start over/i })
    await user.click(startOverBtn)
    expect(screen.getByLabelText(/Bill name/i)).toHaveValue('')
  })

  it('shows scan services for a photo, offers Set up for unconfigured ones, handles failed scan, and lets you type it in instead', async () => {
    setReceiptSettings({ claudeApiKey: 'sk-ant-test-key' })
    const user = userEvent.setup({ delay: null })
    const view = renderNewBill(['/groups/group-1/bills/new'])
    resetDraftIfShown()
    await screen.findByText('Beach Trip')

    const fileInput = view.container.querySelector('input[type="file"]')
    expect(fileInput).not.toBeNull()
    const photo = new File(['fake-image'], 'receipt.jpg', { type: 'image/jpeg' })
    fireEvent.change(fileInput, { target: { files: [photo] } })

    expect(await screen.findByText(/Read it with/i)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Set up/i }).length).toBeGreaterThan(0)

    // Failed scan keeps the photo / services available
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: { message: 'boom' } }),
      text: async () => JSON.stringify({ error: { message: 'boom' } }),
    })
    await user.click(screen.getByText(/Anthropic Claude/i))
    const scanBtn = screen.getByRole('button', { name: /Scan with/i })
    await user.click(scanBtn)
    await waitFor(() => expect(screen.getByText(/boom/i)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /Scan with/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /View full photo/i })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Type it in instead/i }))
    expect(screen.getByLabelText(/Amount/i)).toBeInTheDocument()
    resetDraftIfShown()
  })

  it('offline: hides/disables scanning, only offers cached groups, and saves a single-amount draft to IndexedDB', async () => {
    setOnline(false)
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, [GROUP_BEACH, GROUP_HOME])
    setCachedPersonalGroupId('personal-1')
    groupViewCache.set('group-1', {
      group: GROUP_BEACH,
      allMembers: RAW_MEMBERS.filter((m) => m.group_id === 'group-1').map((m) => ({
        id: m.id,
        userId: m.user_id,
        name: m.name,
        active: m.active,
        avatarIcon: m.avatar_icon,
        isGuest: m.is_guest,
      })),
      categories: RAW_CATEGORIES.filter((c) => c.group_id === 'group-1'),
      bills: [],
      billPersonalTotals: {},
      settlement: [],
      weekTotal: 0,
      monthTotal: 0,
    })

    // Reject if anything tries to touch Supabase offline
    mockFrom.mockImplementation(() => {
      throw new Error('Offline test must not call Supabase')
    })

    const user = userEvent.setup({ delay: null })
    renderNewBill(['/bills/new'])
    resetDraftIfShown()

    expect(screen.queryByText(/Read it with/i)).toBeNull()
    await user.click(findGroupTrigger())
    const sheet = await screen.findByRole('dialog', { name: /Which group\?/i })
    expect(within(sheet).getByText('Beach Trip')).toBeInTheDocument()
    const flatTitle = within(sheet).queryByText('Flat 3B')
    if (flatTitle) expect(flatTitle.closest('button')).toBeDisabled()

    await user.click(within(sheet).getByText('Beach Trip'))
    await user.type(screen.getByLabelText(/Bill name/i), 'Offline cafe')
    await user.type(screen.getByLabelText(/Amount/i), '7.50')
    await user.click(saveButton())

    await waitFor(async () => expect(await readOutboxEntries(TEST_USER.id)).toHaveLength(1))
    expect(mockFrom).not.toHaveBeenCalled()
  })
})
