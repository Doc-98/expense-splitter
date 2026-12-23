import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { groupViewCache } from '../lib/groupViewCache'
import { clearCachedPersonalGroupId, setCachedPersonalGroupId } from '../lib/personalGroupCache'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { clearAllOfflineData, setActiveOfflineUser } from '../lib/offlineDb'
import { clearOutboxMemoryState } from '../lib/offlineOutbox'
import Groups from './Groups'
import GroupSplit from './GroupSplit'
import Settings from './Settings'
import AccountStats from './AccountStats'

const { mockFrom, mockRpc, mockChannel, mockRemoveChannel } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
}))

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

vi.mock('../components/SettingsUpdatesSection', () => ({ default: () => <div /> }))

const TEST_USER = { id: 'user-me', email: 'alice@example.com' }
const MEMBERS = [
  { id: 'member-alice', group_id: 'group-1', user_id: 'user-me', name: 'Alice', active: true, avatar_icon: null },
  { id: 'member-bob', group_id: 'group-1', user_id: 'user-bob', name: 'Bob', active: true, avatar_icon: null },
]
const PERSONAL_MEMBERS = [
  { id: 'member-personal-alice', group_id: 'personal-1', user_id: 'user-me', name: 'Alice', active: true, avatar_icon: null },
]
const SHARED_GROUP = { id: 'group-1', name: 'Beach Trip', is_personal: false, admin_id: 'member-alice', invite_code: 'abc' }
const PERSONAL_GROUP = { id: 'personal-1', name: 'Personal', is_personal: true, admin_id: 'member-personal-alice', invite_code: 'p1' }

const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
const originalIndexedDb = globalThis.indexedDB

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
}

function makeQuery(rows) {
  let single = false
  const resolve = () => Promise.resolve({ data: single ? (rows[0] ?? null) : rows, error: null })
  const chain = {
    select: () => chain,
    eq: (col, val) => {
      if (Array.isArray(rows) && rows.length > 0 && col in rows[0]) {
        rows = rows.filter((r) => r[col] === val)
      }
      return chain
    },
    in: () => chain,
    order: () => chain,
    limit: () => chain,
    single: () => {
      single = true
      return resolve()
    },
    maybeSingle: () => {
      single = true
      return resolve()
    },
    then: (onFulfilled, onRejected) => resolve().then(onFulfilled, onRejected),
  }
  return chain
}

function makeChannel() {
  const ch = {
    on: () => ch,
    subscribe: (cb) => {
      cb?.('SUBSCRIBED')
      return ch
    },
  }
  return ch
}

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname}</div>
}

function renderAt(path, routePath, element) {
  return render(
    <CurrencyProvider>
      <AuthContext.Provider
        value={{ session: { user: TEST_USER }, user: TEST_USER, displayName: 'Alice', setDisplayName: vi.fn() }}
      >
        <MemoryRouter initialEntries={[path]}>
          <Where />
          <Routes>
            <Route path={routePath} element={element} />
            <Route path="/bills/new" element={<div>New bill route</div>} />
            <Route path="/groups/:groupId/bills/new" element={<div>Group new bill route</div>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </CurrencyProvider>
  )
}

function renderGroupRoute(path) {
  return render(
    <CurrencyProvider>
      <AuthContext.Provider
        value={{ session: { user: TEST_USER }, user: TEST_USER, displayName: 'Alice', setDisplayName: vi.fn() }}
      >
        <MemoryRouter initialEntries={[path]}>
          <Where />
          <Routes>
            <Route path="/groups/:groupId" element={<GroupSplit />}>
              <Route index element={null} />
              <Route path="bills/new" element={<div>Group new bill route</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </CurrencyProvider>
  )
}

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser(TEST_USER.id)
  clearOutboxMemoryState()
  clearAllLruCaches()
  clearCachedPersonalGroupId()
  setOnline(true)

  if (!document.getElementById('print-root')) {
    const el = document.createElement('div')
    el.id = 'print-root'
    document.body.appendChild(el)
  }

  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'groups') return makeQuery([SHARED_GROUP, PERSONAL_GROUP])
    if (table === 'group_members') return makeQuery([...MEMBERS, ...PERSONAL_MEMBERS])
    if (table === 'categories') return makeQuery([])
    if (table === 'bills') return makeQuery([])
    return makeQuery([])
  })
  mockRpc.mockReset().mockImplementation((fn) => {
    if (fn === 'get_group_bills') return Promise.resolve({ data: [], error: null })
    if (fn === 'get_group_balances') return Promise.resolve({ data: [], error: null })
    if (fn === 'get_or_create_personal_group') return Promise.resolve({ data: 'personal-1', error: null })
    return Promise.resolve({ data: [], error: null })
  })
  mockChannel.mockReset().mockImplementation(makeChannel)
  mockRemoveChannel.mockReset()
})

afterEach(async () => {
  cleanup()
  await clearAllOfflineData()
  clearOutboxMemoryState()
  setActiveOfflineUser(null)
  globalThis.indexedDB = originalIndexedDb
  document.getElementById('print-root')?.remove()
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
  clearAllLruCaches()
  clearCachedPersonalGroupId()
})

describe('Floating New bill and Scan a receipt buttons (black-box)', () => {
  it('shows both buttons on the main page and New bill opens /bills/new', async () => {
    const user = userEvent.setup({ delay: null })
    renderAt('/', '/', <Groups />)

    const newBillBtn = await screen.findByRole('button', { name: /New bill/i })
    const scanBtn = screen.getByRole('button', { name: /Scan a receipt/i })
    expect(newBillBtn).toBeInTheDocument()
    expect(scanBtn).toBeInTheDocument()

    await user.click(newBillBtn)
    expect(screen.getByTestId('where')).toHaveTextContent('/bills/new')
  })

  it('shows both buttons on a shared group page, removes the inline New bill row, and opens /groups/:groupId/bills/new', async () => {
    const user = userEvent.setup({ delay: null })
    renderGroupRoute('/groups/group-1')

    expect(await screen.findByRole('heading', { level: 1, name: 'Beach Trip' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /New bill/i })).toBeNull()
    expect(screen.queryByPlaceholderText(/New bill/i)).toBeNull()

    const newBillBtn = screen.getByRole('button', { name: /New bill/i })
    const scanBtn = screen.getByRole('button', { name: /Scan a receipt/i })
    expect(newBillBtn).toBeInTheDocument()
    expect(scanBtn).toBeInTheDocument()

    await user.click(newBillBtn)
    expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1/bills/new')
  })

  it('shows both buttons on the Personal group page', async () => {
    renderGroupRoute('/groups/personal-1')

    expect(await screen.findAllByRole('heading', { level: 1, name: 'Personal' })).not.toHaveLength(0)
    expect(screen.getByRole('button', { name: /New bill/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Scan a receipt/i })).toBeInTheDocument()
  })

  it('does not show the floating buttons on Settings or Stats', async () => {
    const settings = renderAt('/settings', '/settings', <Settings />)
    await screen.findByRole('heading', { level: 1, name: 'Profile' })
    expect(screen.queryByRole('button', { name: /New bill/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Scan a receipt/i })).toBeNull()
    settings.unmount()

    renderAt('/stats', '/stats', <AccountStats />)
    expect(screen.queryByRole('button', { name: /New bill/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Scan a receipt/i })).toBeNull()
  })

  it('disables or hides scanning offline while keeping New bill available', async () => {
    setOnline(false)
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, [SHARED_GROUP])
    setCachedPersonalGroupId('personal-1')
    groupViewCache.set('group-1', {
      group: SHARED_GROUP,
      allMembers: MEMBERS.map((m) => ({
        id: m.id,
        userId: m.user_id,
        name: m.name,
        active: m.active,
        avatarIcon: m.avatar_icon,
        isGuest: false,
      })),
      categories: [],
      bills: [],
      billPersonalTotals: {},
      settlement: [],
      weekTotal: 0,
      monthTotal: 0,
    })

    const home = renderAt('/', '/', <Groups />)
    const homeNewBill = screen.getByRole('button', { name: /New bill/i })
    expect(homeNewBill).toBeEnabled()
    const homeScan = screen.queryByRole('button', { name: /Scan a receipt/i })
    if (homeScan) expect(homeScan).toBeDisabled()
    home.unmount()

    renderGroupRoute('/groups/group-1')
    expect(screen.getByRole('button', { name: /New bill/i })).toBeEnabled()
    const groupScan = screen.queryByRole('button', { name: /Scan a receipt/i })
    if (groupScan) expect(groupScan).toBeDisabled()
  })
})
