import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { groupViewCache } from '../lib/groupViewCache'
import { clearHandoff, peekHandoff } from '../lib/newBillHandoff'
import { clearCachedPersonalGroupId, setCachedPersonalGroupId } from '../lib/personalGroupCache'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { clearAllOfflineData, setActiveOfflineUser } from '../lib/offlineDb'
import { clearOutboxMemoryState } from '../lib/offlineOutbox'
import FloatingBillButtons from './FloatingBillButtons'
import Groups from '../pages/Groups'
import GroupSplit from '../pages/GroupSplit'
import Settings from '../pages/Settings'
import AccountStats from '../pages/AccountStats'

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

vi.mock('../context/ThemeContext', () => ({ useTheme: () => ({ mode: 'system', theme: 'light', setMode: vi.fn() }) }))
vi.mock('./SettingsUpdatesSection', () => ({ default: () => <div /> }))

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
  return (
    <>
      <div data-testid="where">{loc.pathname}</div>
      <div data-testid="handoff">{loc.state?.handoff}</div>
    </>
  )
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
              <Route path="bills/:billId" element={<div>Bill route</div>} />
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

describe('the pages with floating buttons', () => {
  it('offers a new group or a new bill behind the + on the main page', async () => {
    const user = userEvent.setup({ delay: null })
    renderAt('/', '/', <Groups />)

    expect(await screen.findByRole('button', { name: 'Scan a receipt' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^New/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(screen.getByRole('button', { name: /^New group/ })).toBeInTheDocument()
    // The camera makes room for the choices, and the + is now what closes them.
    expect(screen.queryByRole('button', { name: 'Create' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('button', { name: 'Create' })).toHaveAttribute('aria-expanded', 'false')

    await user.click(screen.getByRole('button', { name: 'Create' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Create' }))
    await user.click(screen.getByRole('button', { name: /^New bill/ }))
    expect(screen.getByTestId('where')).toHaveTextContent('/bills/new')
  })

  it('shows both buttons on a shared group page, removes the inline New bill row, and opens /groups/:groupId/bills/new', async () => {
    const user = userEvent.setup({ delay: null })
    renderGroupRoute('/groups/group-1')

    expect(await screen.findByRole('heading', { level: 1, name: 'Beach Trip' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /New bill/i })).toBeNull()
    expect(screen.queryByPlaceholderText(/New bill/i)).toBeNull()

    const newBillBtn = screen.getByRole('button', { name: 'New bill' })
    const scanBtn = screen.getByRole('button', { name: 'Scan a receipt' })
    expect(newBillBtn).toBeInTheDocument()
    expect(scanBtn).toBeInTheDocument()

    await user.click(newBillBtn)
    expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1/bills/new')
  })

  it('shows both buttons on the Personal group page', async () => {
    renderGroupRoute('/groups/personal-1')

    expect(await screen.findAllByRole('heading', { level: 1, name: 'Personal' })).not.toHaveLength(0)
    expect(screen.getByRole('button', { name: 'New bill' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Scan a receipt' })).toBeInTheDocument()
  })

  it('does not show the floating buttons on Settings or Stats', async () => {
    const settings = renderAt('/settings', '/settings', <Settings />)
    await screen.findByRole('heading', { level: 1, name: 'Settings' })
    expect(screen.queryByRole('button', { name: 'New bill' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Scan a receipt' })).toBeNull()
    settings.unmount()

    renderAt('/stats', '/stats', <AccountStats />)
    expect(screen.queryByRole('button', { name: 'New bill' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Scan a receipt' })).toBeNull()
  })

  it('puts the buttons out of the way while the page scrolls down', () => {
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(3000)
    vi.stubGlobal('scrollY', 0)
    const scrollTo = (...places) =>
      act(() => {
        for (const y of places) {
          vi.stubGlobal('scrollY', y)
          window.dispatchEvent(new Event('scroll'))
        }
      })
    try {
      render(<FloatingBillButtons />, { wrapper: MemoryRouter })
      const buttons = screen.getByRole('button', { name: 'New bill' }).closest('.fab-group')
      scrollTo(10, 100, 200)
      expect(buttons).toHaveClass('is-tucked')
      scrollTo(120)
      expect(buttons).not.toHaveClass('is-tucked')
    } finally {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  })

  it('disables scanning offline while keeping New bill available', async () => {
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
    expect(screen.getByRole('button', { name: 'Scan a receipt' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(screen.getByRole('button', { name: /^New bill/ })).toBeEnabled()
    // A group is made on the server.
    expect(screen.getByRole('button', { name: /^New group/ })).toBeDisabled()
    home.unmount()

    renderGroupRoute('/groups/group-1')
    expect(screen.getByRole('button', { name: 'New bill' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Scan a receipt' })).toBeDisabled()
  })
})

describe('on a computer with room for two panes', () => {
  const holding = (...files) => ({ dataTransfer: { types: ['Files'], files } })
  beforeEach(() => {
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
  })
  afterEach(() => {
    delete window.matchMedia
    clearHandoff()
  })

  it('puts words on the buttons until a bill is open, and hides them for a new one', async () => {
    const group = renderGroupRoute('/groups/group-1')
    expect(await screen.findByRole('button', { name: 'Upload a receipt' })).toHaveTextContent('Upload a receipt')
    expect(screen.getByRole('button', { name: 'New bill' })).toHaveTextContent('New bill')
    group.unmount()

    const bill = renderGroupRoute('/groups/group-1/bills/bill-1')
    expect(await screen.findByRole('button', { name: 'Upload a receipt' })).toHaveTextContent(/^$/)
    expect(screen.getByRole('button', { name: 'New bill' })).toHaveTextContent(/^$/)
    bill.unmount()

    renderGroupRoute('/groups/group-1/bills/new')
    expect(await screen.findByText('Group new bill route')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New bill' })).toBeNull()
  })

  it('starts a bill in this group from a receipt dropped where no bill is open', async () => {
    renderGroupRoute('/groups/group-1')
    await screen.findByRole('heading', { level: 1, name: 'Beach Trip' })
    const pane = screen.getByText('No bill open')

    fireEvent.drop(pane, holding(new File(['x'], 'plan.docx', { type: 'application/msword' })))
    expect(screen.getByRole('alert')).toHaveTextContent('“plan.docx”')
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/groups\/group-1$/)

    fireEvent.dragOver(pane, holding())
    expect(screen.getByText('Drop it to start a new bill')).toBeInTheDocument()
    fireEvent.drop(pane, holding(new File(['x'], 'receipt.jpg', { type: 'image/jpeg' })))
    expect(await screen.findByText('Group new bill route')).toBeInTheDocument()
  })

  it('takes several receipts dropped there, leaving out what it cannot read', async () => {
    renderGroupRoute('/groups/group-1')
    await screen.findByRole('heading', { level: 1, name: 'Beach Trip' })
    const [a, bad, b] = ['a.jpg', 'plan.docx', 'b.pdf'].map((name) => new File(['x'], name, { type: '' }))
    fireEvent.drop(screen.getByText('No bill open'), holding(a, bad, b))
    expect(await screen.findByText('Group new bill route')).toBeInTheDocument()
    expect(peekHandoff(screen.getByTestId('handoff').textContent)).toEqual({ files: [a, b], fileProblem: expect.stringContaining('“plan.docx”') })
  })

  it('takes no drop without a connection', async () => {
    setOnline(false)
    groupViewCache.set('group-1', {
      group: SHARED_GROUP, allMembers: [], categories: [], bills: [], billPersonalTotals: {}, settlement: [], weekTotal: 0, monthTotal: 0,
    })
    renderGroupRoute('/groups/group-1')
    const pane = await screen.findByText('No bill open')
    fireEvent.drop(pane, holding(new File(['x'], 'receipt.jpg', { type: 'image/jpeg' })))
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/groups\/group-1$/)
  })

  it("names the group while a file is over the pane, even before the group has loaded", () => {
    mockFrom.mockImplementation(() => new Proxy({}, { get: (_t, key, self) => (key === 'then' ? () => {} : () => self) }))
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, [SHARED_GROUP])
    renderGroupRoute('/groups/group-1')
    fireEvent.dragOver(screen.getByText('No bill open'), holding())
    expect(screen.getByText('In Beach Trip')).toBeInTheDocument()
  })

  it('keeps the words but also the camera on a touch tablet, which takes no drop', async () => {
    window.matchMedia = (query) => ({ matches: query.includes('min-width'), addEventListener() {}, removeEventListener() {} })
    renderGroupRoute('/groups/group-1')
    expect(await screen.findByRole('button', { name: 'Scan a receipt' })).toHaveTextContent('Scan a receipt')
    fireEvent.drop(screen.getByText('No bill open'), holding(new File(['x'], 'receipt.jpg', { type: 'image/jpeg' })))
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/groups\/group-1$/)
  })
})
