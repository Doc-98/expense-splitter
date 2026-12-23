import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
import Groups from '../pages/Groups'
import GroupSplit from '../pages/GroupSplit'
import NewBill from '../pages/NewBill'

const { mockFrom, mockRpc, mockChannel, mockRemoveChannel, mockFetchAllGroupMembers } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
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
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))

const TEST_USER = { id: 'user-me', email: 'alice@example.com' }
const MEMBERS = [
  { id: 'member-alice', userId: 'user-me', name: 'Alice', active: true, avatarIcon: null, isGuest: false },
  { id: 'member-bob', userId: 'user-bob', name: 'Bob', active: true, avatarIcon: null, isGuest: false },
]
const SHARED_GROUP = { id: 'group-1', name: 'Beach Trip', is_personal: false, admin_id: 'member-alice', invite_code: 'abc' }
const PERSONAL_GROUP = { id: 'personal-1', name: 'Personal', is_personal: true, admin_id: 'member-alice', invite_code: 'p1' }

const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
const originalIndexedDb = globalThis.indexedDB
const originalMatchMedia = window.matchMedia
const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
}

function mockMedia({ wide = false, mouse = false } = {}) {
  window.matchMedia = vi.fn().mockImplementation((query) => {
    let matches = false
    if (query.includes('min-width: 1024px') && (query.includes('hover: hover') || query.includes('pointer: fine'))) {
      matches = wide && mouse
    } else if (query.includes('min-width: 1024px')) {
      matches = wide
    } else if (query.includes('hover: hover') || query.includes('pointer: fine')) {
      matches = mouse
    }
    return { matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }
  })
}

function makeQuery(rows) {
  let single = false
  const resolve = () => Promise.resolve({ data: single ? (rows[0] ?? null) : rows, error: null })
  const chain = {
    select: () => chain,
    eq: (col, val) => {
      if (Array.isArray(rows) && rows.length > 0 && col in rows[0]) rows = rows.filter((r) => r[col] === val)
      return chain
    },
    in: () => chain,
    order: () => chain,
    limit: () => chain,
    single: () => ((single = true), resolve()),
    maybeSingle: () => ((single = true), resolve()),
    then: (onFulfilled, onRejected) => resolve().then(onFulfilled, onRejected),
  }
  return chain
}

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname}</div>
}

function renderApp(path) {
  return render(
    <CurrencyProvider>
      <AuthContext.Provider
        value={{ session: { user: TEST_USER }, user: TEST_USER, displayName: 'Alice', setDisplayName: vi.fn() }}
      >
        <MemoryRouter initialEntries={[path]}>
          <Where />
          <Routes>
            <Route path="/" element={<Groups />} />
            <Route path="/bills/new" element={<NewBill />} />
            <Route path="/groups/:groupId" element={<GroupSplit />}>
              <Route index element={null} />
              <Route path="bills/new" element={<NewBill />} />
              <Route path="bills/:billId" element={<div>Open bill detail</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </CurrencyProvider>
  )
}

function dragData(files, types = ['Files']) {
  return { dataTransfer: { types, files } }
}

beforeEach(() => {
  localStorage.clear()
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser(TEST_USER.id)
  clearOutboxMemoryState()
  clearAllLruCaches()
  clearCachedPersonalGroupId()
  setOnline(true)
  URL.createObjectURL = vi.fn(() => 'blob:mock-receipt')
  URL.revokeObjectURL = vi.fn()

  if (!document.getElementById('print-root')) {
    const el = document.createElement('div')
    el.id = 'print-root'
    document.body.appendChild(el)
  }

  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'groups') return makeQuery([SHARED_GROUP, PERSONAL_GROUP])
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
  mockChannel.mockReset().mockImplementation(() => {
    const ch = { on: () => ch, subscribe: (cb) => (cb?.('SUBSCRIBED'), ch) }
    return ch
  })
  mockRemoveChannel.mockReset()
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
})

afterEach(async () => {
  cleanup()
  await clearAllOfflineData()
  clearOutboxMemoryState()
  setActiveOfflineUser(null)
  globalThis.indexedDB = originalIndexedDb
  window.matchMedia = originalMatchMedia
  URL.createObjectURL = originalCreateObjectURL
  URL.revokeObjectURL = originalRevokeObjectURL
  document.getElementById('print-root')?.remove()
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
  clearAllLruCaches()
  clearCachedPersonalGroupId()
})

describe('Floating buttons on a computer (black-box, points 13-16)', () => {
  it('shows words on desktop with no bill open, on main page and group page', async () => {
    mockMedia({ wide: true, mouse: true })
    const home = renderApp('/')
    const homeUpload = await screen.findByRole('button', { name: 'Upload a receipt' })
    const homeNew = screen.getByRole('button', { name: 'New bill' })
    expect(homeUpload.textContent).toMatch(/Upload a receipt/)
    expect(homeNew.textContent).toMatch(/New bill/)
    home.unmount()

    renderApp('/groups/group-1')
    const groupUpload = await screen.findByRole('button', { name: 'Upload a receipt' })
    const groupNew = screen.getByRole('button', { name: 'New bill' })
    expect(groupUpload.textContent).toMatch(/Upload a receipt/)
    expect(groupNew.textContent).toMatch(/New bill/)
  })

  it('shows icons only when a bill is open on desktop, keeping accessible names', async () => {
    mockMedia({ wide: true, mouse: true })
    renderApp('/groups/group-1/bills/b1')
    expect(await screen.findByText('Open bill detail')).toBeInTheDocument()
    const upload = screen.getByRole('button', { name: 'Upload a receipt' })
    const newBill = screen.getByRole('button', { name: 'New bill' })
    expect(upload.textContent.trim()).toBe('')
    expect(newBill.textContent.trim()).toBe('')
  })

  it('shows icons only below 1024px, keeps words and camera on a wide touch tablet', async () => {
    mockMedia({ wide: false, mouse: true })
    const narrowMouse = renderApp('/groups/group-1')
    const narrowUpload = await screen.findByRole('button', { name: 'Upload a receipt' })
    expect(narrowUpload.textContent.trim()).toBe('')
    narrowMouse.unmount()

    mockMedia({ wide: true, mouse: false })
    const tablet = renderApp('/groups/group-1')
    const tabletScan = await screen.findByRole('button', { name: 'Scan a receipt' })
    expect(tabletScan.textContent).toMatch(/Scan a receipt/)
    expect(screen.getByRole('button', { name: 'New bill' }).textContent).toMatch(/New bill/)
    tablet.unmount()

    mockMedia({ wide: false, mouse: false })
    renderApp('/groups/group-1')
    const phoneScan = await screen.findByRole('button', { name: 'Scan a receipt' })
    expect(phoneScan.textContent.trim()).toBe('')
  })

  it('computer Upload picker has no capture, stays on page when cancelled, and rejects wrong files', async () => {
    mockMedia({ wide: true, mouse: true })
    const user = userEvent.setup({ delay: null, applyAccept: false })
    const view = renderApp('/groups/group-1')
    await screen.findByRole('button', { name: 'Upload a receipt' })

    const input = view.container.querySelector('input[type="file"]')
    expect(input).not.toBeNull()
    expect(input).not.toHaveAttribute('capture')
    expect(input.getAttribute('accept')).toMatch(/application\/pdf/)
    expect(input.getAttribute('accept')).toMatch(/text\/plain/)

    fireEvent(input, new Event('cancel'))
    expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1')

    const docx = new File(['x'], 'bad.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    await user.upload(input, docx)
    expect(await screen.findByText(/bad\.docx/)).toBeInTheDocument()
    expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1')
  })

  it('touch Scan a receipt uses capture and cancelling opens the new bill page without a photo', async () => {
    mockMedia({ wide: false, mouse: false })
    const view = renderApp('/groups/group-1')
    await screen.findByRole('button', { name: 'Scan a receipt' })

    const input = view.container.querySelector('input[type="file"]')
    expect(input).not.toBeNull()
    expect(input).toHaveAttribute('capture')

    fireEvent(input, new Event('cancel'))
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1/bills/new'))
    expect(screen.queryByText(/Read it with/i)).toBeNull()
  })

  it('drops a valid receipt on "No bill open" to start that group’s new bill, and rejects wrong/multiple files', async () => {
    mockMedia({ wide: true, mouse: true })
    renderApp('/groups/group-1')
    const emptyHeading = await screen.findByText('No bill open')
    const dropZone = emptyHeading.closest('div')
    const photo = new File(['img'], 'receipt.jpg', { type: 'image/jpeg' })

    fireEvent.dragOver(dropZone, dragData([photo]))
    expect(await screen.findByText(/Drop it to start a new bill/i)).toBeInTheDocument()
    expect(screen.getByText(/In Beach Trip/i)).toBeInTheDocument()

    // Wrong file stays put and shows error
    const svg = new File(['<svg/>'], 'bad.svg', { type: 'image/svg+xml' })
    fireEvent.drop(dropZone, dragData([svg]))
    expect(await screen.findByText(/bad\.svg/)).toBeInTheDocument()
    expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1')

    // Multiple files show dedicated message
    fireEvent.drop(dropZone, dragData([photo, new File(['b'], 'two.jpg', { type: 'image/jpeg' })]))
    expect(await screen.findByText('Drop one receipt at a time.')).toBeInTheDocument()
    expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1')

    // Valid file opens new bill page with receipt loaded
    fireEvent.drop(dropZone, dragData([photo]))
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1/bills/new'))
    expect(await screen.findByText(/Read it with/i)).toBeInTheDocument()
    // Reset draft for later tests
    const startOver = screen.queryByRole('button', { name: /Start over/i })
    if (startOver) fireEvent.click(startOver)
  })

  it('ignores drops on "No bill open" when offline or on a touch tablet', async () => {
    const photo = new File(['img'], 'receipt.jpg', { type: 'image/jpeg' })

    mockMedia({ wide: true, mouse: false })
    const tablet = renderApp('/groups/group-1')
    const tabletZone = (await screen.findByText('No bill open')).closest('div')
    fireEvent.dragEnter(tabletZone, dragData([photo]))
    expect(screen.queryByText(/Drop it to start a new bill/i)).toBeNull()
    fireEvent.drop(tabletZone, dragData([photo]))
    expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1')
    tablet.unmount()

    setOnline(false)
    mockMedia({ wide: true, mouse: true })
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, [SHARED_GROUP])
    setCachedPersonalGroupId('personal-1')
    groupViewCache.set('group-1', {
      group: SHARED_GROUP,
      allMembers: MEMBERS,
      categories: [],
      bills: [],
      billPersonalTotals: {},
      settlement: [],
      weekTotal: 0,
      monthTotal: 0,
    })
    renderApp('/groups/group-1')
    const offlineZone = (await screen.findByText('No bill open')).closest('div')
    fireEvent.dragEnter(offlineZone, dragData([photo]))
    expect(screen.queryByText(/Drop it to start a new bill/i)).toBeNull()
    fireEvent.drop(offlineZone, dragData([photo]))
    expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1')
  })
})
