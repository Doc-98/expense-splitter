import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'
import { groupViewCache } from '../lib/groupViewCache'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { clearAllOfflineData, setActiveOfflineUser } from '../lib/offlineDb'
import { clearOutboxMemoryState } from '../lib/offlineOutbox'
import GroupSplit from './GroupSplit'
import NewBill from './NewBill'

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

function renderGroupWithNewBill(path) {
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
              <Route path="bills/new" element={<NewBill />} />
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

async function resetDraft() {
  const startOver = screen.queryByRole('button', { name: /Start over/i })
  if (startOver) {
    await act(async () => {
      fireEvent.click(startOver)
    })
    return
  }
  const cancel = screen.queryByRole('button', { name: 'Cancel' })
  if (cancel) {
    await act(async () => {
      fireEvent.click(cancel)
    })
    const dialog = screen.queryByRole('dialog')
    if (dialog) {
      const discard = within(dialog).queryByRole('button', { name: /Discard/i })
      if (discard) {
        await act(async () => {
          fireEvent.click(discard)
        })
      }
    }
  }
}

beforeEach(() => {
  localStorage.clear()
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser(TEST_USER.id)
  clearOutboxMemoryState()
  clearAllLruCaches()
  setOnline(true)
  URL.createObjectURL = vi.fn(() => 'blob:mock-receipt')
  URL.revokeObjectURL = vi.fn()

  if (!document.getElementById('print-root')) {
    const el = document.createElement('div')
    el.id = 'print-root'
    document.body.appendChild(el)
  }

  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'groups') return makeQuery([SHARED_GROUP])
    return makeQuery([])
  })
  mockRpc.mockReset().mockImplementation(() => Promise.resolve({ data: [], error: null }))
  mockChannel.mockReset().mockImplementation(() => {
    const ch = { on: () => ch, subscribe: (cb) => (cb?.('SUBSCRIBED'), ch) }
    return ch
  })
  mockRemoveChannel.mockReset()
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
})

afterEach(async () => {
  await resetDraft()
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
})

describe('NewBill on a computer (black-box, points 14-17)', () => {
  it('shows "Choose a file" with input "Receipt file" on a computer, and Camera/Gallery/File on touch', async () => {
    mockMedia({ wide: true, mouse: true })
    const desktop = renderGroupWithNewBill('/groups/group-1/bills/new')
    expect(await screen.findByRole('button', { name: 'Choose a file' })).toBeInTheDocument()
    const input = screen.getByLabelText('Receipt file')
    expect(input).not.toHaveAttribute('capture')
    expect(screen.queryByRole('button', { name: 'Camera' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Gallery' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'File' })).toBeNull()
    desktop.unmount()

    mockMedia({ wide: false, mouse: false })
    renderGroupWithNewBill('/groups/group-1/bills/new')
    expect(await screen.findByRole('button', { name: 'Camera' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Gallery' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'File' })).toBeInTheDocument()
  })

  it('drops a receipt on the form, shows "Drop it to add the receipt", and replaces it via "Choose another file"', async () => {
    mockMedia({ wide: true, mouse: true })
    const user = userEvent.setup({ delay: null })
    renderGroupWithNewBill('/groups/group-1/bills/new')
    const dropTarget = (await screen.findByRole('button', { name: 'Choose a file' })).closest('div')
    const photo = new File(['img'], 'first.jpg', { type: 'image/jpeg' })

    fireEvent.dragOver(dropTarget, dragData([photo]))
    expect(await screen.findByText(/Drop it to add the receipt/i)).toBeInTheDocument()

    fireEvent.drop(dropTarget, dragData([photo]))
    expect(await screen.findByText(/Read it with/i)).toBeInTheDocument()

    const replaceBtn = screen.getByRole('button', { name: 'Choose another file' })
    expect(replaceBtn).toBeInTheDocument()
    const second = new File(['img2'], 'second.jpg', { type: 'image/jpeg' })
    await user.upload(screen.getByLabelText('Receipt file'), second)
    expect(await screen.findByText(/Read it with/i)).toBeInTheDocument()
  })

  it('rejects wrong files on Choose a file, drop, and Choose another file while keeping a good receipt', async () => {
    mockMedia({ wide: true, mouse: true })
    const user = userEvent.setup({ delay: null, applyAccept: false })
    renderGroupWithNewBill('/groups/group-1/bills/new')
    const input = await screen.findByLabelText('Receipt file')

    const docx = new File(['doc'], 'report.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    await user.upload(input, docx)
    expect(await screen.findByText(/report\.docx/)).toBeInTheDocument()
    expect(screen.queryByText(/Read it with/i)).toBeNull()

    // Attach a good receipt
    const good = new File(['img'], 'good.jpg', { type: 'image/jpeg' })
    await user.upload(input, good)
    expect(await screen.findByText(/Read it with/i)).toBeInTheDocument()

    // Drop bad files / multiple files -> keep good receipt
    const attachedDropTarget = screen.getByRole('button', { name: 'View full photo' })
    const svg = new File(['<svg/>'], 'bad.svg', { type: 'image/svg+xml' })
    fireEvent.drop(attachedDropTarget, dragData([svg]))
    expect(await screen.findByText(/bad\.svg/)).toBeInTheDocument()
    expect(screen.getByText(/Read it with/i)).toBeInTheDocument()

    const folder = new File([], 'FolderName', { type: '' })
    fireEvent.drop(attachedDropTarget, dragData([folder]))
    expect(await screen.findByText(/FolderName/)).toBeInTheDocument()
    expect(screen.getByText(/Read it with/i)).toBeInTheDocument()

    fireEvent.drop(attachedDropTarget, dragData([good, new File(['b'], 'two.jpg', { type: 'image/jpeg' })]))
    expect(await screen.findByText('Drop one receipt at a time.')).toBeInTheDocument()
    expect(screen.getByText(/Read it with/i)).toBeInTheDocument()

    // Wrong file via Choose another file keeps good receipt
    await user.upload(screen.getByLabelText('Receipt file'), docx)
    expect(await screen.findByText(/report\.docx/)).toBeInTheDocument()
    expect(screen.getByText(/Read it with/i)).toBeInTheDocument()
  })

  it.each(['photo.heic', 'receipt.pdf', 'receipt.html'])('accepts empty-type %s on the form', async (name) => {
    mockMedia({ wide: true, mouse: true })
    renderGroupWithNewBill('/groups/group-1/bills/new')
    const dropTarget = (await screen.findByRole('button', { name: 'Choose a file' })).closest('div')
    const file = new File(['data'], name, { type: '' })

    fireEvent.drop(dropTarget, dragData([file]))
    expect(await screen.findByText(/Read it with/i)).toBeInTheDocument()
  })

  it('ignores drops on the form when offline or on a touch device', async () => {
    const photo = new File(['img'], 'receipt.jpg', { type: 'image/jpeg' })

    mockMedia({ wide: false, mouse: false })
    const touch = renderGroupWithNewBill('/groups/group-1/bills/new')
    const touchTarget = (await screen.findByRole('button', { name: 'Camera' })).closest('div')
    fireEvent.dragOver(touchTarget, dragData([photo]))
    expect(screen.queryByText(/Drop it to add the receipt/i)).toBeNull()
    fireEvent.drop(touchTarget, dragData([photo]))
    expect(screen.queryByText(/Read it with/i)).toBeNull()
    touch.unmount()

    setOnline(false)
    mockMedia({ wide: true, mouse: true })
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
    renderGroupWithNewBill('/groups/group-1/bills/new')
    await screen.findByLabelText(/Bill name/i)
    const offlineTarget = screen.queryByLabelText('Receipt') ?? screen.getByLabelText(/Bill name/i).closest('div')
    fireEvent.dragOver(offlineTarget, dragData([photo]))
    expect(screen.queryByText(/Drop it to add the receipt/i)).toBeNull()
    fireEvent.drop(offlineTarget, dragData([photo]))
    expect(screen.queryByText(/Read it with/i)).toBeNull()
  })

  it('preserves an unfinished bill when adding a receipt via desktop corner button, drop, or phone camera (point 17)', async () => {
    const user = userEvent.setup({ delay: null })
    const photo = new File(['img'], 'receipt.jpg', { type: 'image/jpeg' })

    // 1. Desktop corner button
    mockMedia({ wide: true, mouse: true })
    const run1 = renderGroupWithNewBill('/groups/group-1/bills/new')
    await user.type(await screen.findByLabelText(/Bill name/i), 'Dinner')
    run1.unmount()

    const run1b = renderGroupWithNewBill('/groups/group-1')
    await screen.findByRole('button', { name: 'Upload a receipt' })
    const cornerInput = run1b.container.querySelector('input[type="file"]')
    await user.upload(cornerInput, photo)
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1/bills/new'))
    expect(await screen.findByLabelText(/Bill name/i)).toHaveValue('Dinner')
    expect(screen.getByRole('button', { name: /Start over/i })).toBeInTheDocument()
    expect(await screen.findByText(/Read it with/i)).toBeInTheDocument()
    await resetDraft()
    run1b.unmount()

    // 2. Desktop drop on "No bill open"
    const run2 = renderGroupWithNewBill('/groups/group-1/bills/new')
    await user.type(await screen.findByLabelText(/Bill name/i), 'Lunch')
    run2.unmount()

    const run2b = renderGroupWithNewBill('/groups/group-1')
    const dropZone = (await screen.findByText('No bill open')).closest('div')
    fireEvent.drop(dropZone, dragData([photo]))
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1/bills/new'))
    expect(await screen.findByLabelText(/Bill name/i)).toHaveValue('Lunch')
    expect(screen.getByRole('button', { name: /Start over/i })).toBeInTheDocument()
    expect(await screen.findByText(/Read it with/i)).toBeInTheDocument()
    await resetDraft()
    run2b.unmount()

    // 3. Phone camera
    mockMedia({ wide: false, mouse: false })
    const run3 = renderGroupWithNewBill('/groups/group-1/bills/new')
    await user.type(await screen.findByLabelText(/Bill name/i), 'Coffee')
    run3.unmount()

    const run3b = renderGroupWithNewBill('/groups/group-1')
    await screen.findByRole('button', { name: 'Scan a receipt' })
    const phoneInput = run3b.container.querySelector('input[type="file"]')
    await user.upload(phoneInput, photo)
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/groups/group-1/bills/new'))
    expect(await screen.findByLabelText(/Bill name/i)).toHaveValue('Coffee')
    expect(screen.getByRole('button', { name: /Start over/i })).toBeInTheDocument()
    expect(await screen.findByText(/Read it with/i)).toBeInTheDocument()
  })
})
