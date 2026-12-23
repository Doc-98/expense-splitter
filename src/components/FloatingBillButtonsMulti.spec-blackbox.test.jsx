import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { groupViewCache } from '../lib/groupViewCache'
import { clearHandoff, clearUnfinished } from '../lib/newBillHandoff'
import { clearQueue } from '../lib/receiptQueue'
import FloatingBillButtons from './FloatingBillButtons'
import NoBillOpen from './NoBillOpen'
import ScanReceiptButton from './ScanReceiptButton'
import NewBill from '../pages/NewBill'

const { mockParse, mockSave, mockRemove, mockBills, mockRpc, online } = vi.hoisted(() => ({
  mockParse: vi.fn(),
  mockSave: vi.fn(),
  mockRemove: vi.fn(),
  mockBills: vi.fn(),
  mockRpc: vi.fn(),
  online: { value: true },
}))

const GROUPS = {
  g1: { id: 'g1', name: 'Beach Trip', is_personal: false, currency_code: 'EUR' },
  p1: { id: 'p1', name: 'Personal', is_personal: true, currency_code: 'EUR' },
}
const MEMBERS = {
  g1: [
    { id: 'm1', name: 'Anna', userId: 'me', active: true, isGuest: false },
    { id: 'm2', name: 'Luca', userId: 'u2', active: true, isGuest: false },
  ],
  p1: [{ id: 'p-me', name: 'Anna', userId: 'me', active: true, isGuest: false }],
}
const CATEGORIES = { g1: [{ id: 'c1', name: 'Groceries', color: '#534195' }], p1: [] }

vi.mock('../supabaseClient', () => ({
  supabase: {
    rpc: mockRpc,
    from: () => ({
      select: () => ({ eq: (_c, id) => ({ single: () => Promise.resolve({ data: GROUPS[id], error: null }) }) }),
    }),
  },
}))
vi.mock('../lib/onlineStatus', async (original) => ({
  ...(await original()),
  useOnlineStatus: () => ({ isOnline: online.value }),
}))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: (id) => Promise.resolve(MEMBERS[id] || []) }))
vi.mock('../lib/categories', () => ({ fetchCategories: (id) => Promise.resolve(CATEGORIES[id] || []) }))
vi.mock('../lib/groupViewSnapshot', async (original) => ({ ...(await original()), fetchGroupBills: mockBills }))
vi.mock('../lib/groupsList', async (original) => ({
  ...(await original()),
  fetchMyGroups: () => Promise.resolve([GROUPS.g1]),
}))
vi.mock('../lib/newBill', async (original) => ({ ...(await original()), saveNewBill: mockSave, removeNewBill: mockRemove }))
vi.mock('../lib/receipt-parsing', async (original) => ({ ...(await original()), parseReceipt: mockParse }))

const originalMatchMedia = window.matchMedia

function setComputer(isComputer) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: isComputer && /hover:\s*hover|pointer:\s*fine|min-width/i.test(query),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

function GroupStub() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <div>
      <p>At {location.pathname}</p>
      <button type="button" onClick={() => navigate('/groups/g1/bills/new')}>
        Open new bill
      </button>
      <NoBillOpen groupId="g1" />
      <FloatingBillButtons groupId="g1" />
    </div>
  )
}

function renderApp(entries = ['/groups/g1']) {
  return render(
    <AuthContext.Provider value={{ user: { id: 'me', email: 'anna@example.com' } }}>
      <CurrencyProvider>
        <MemoryRouter initialEntries={entries}>
          <Routes>
            <Route path="/groups/:groupId/bills/new" element={<NewBill />} />
            <Route path="/bills/new" element={<NewBill />} />
            <Route path="*" element={<GroupStub />} />
          </Routes>
        </MemoryRouter>
      </CurrencyProvider>
    </AuthContext.Provider>
  )
}

const photo = (name, type = 'image/jpeg') => new File(['x'], name, { type })

beforeEach(() => {
  clearQueue()
  clearUnfinished()
  clearHandoff()
  online.value = true
  mockParse.mockReset().mockResolvedValue({ items: [{ name: 'Milk', unit_price: 2.5, quantity: 1 }] })
  mockSave.mockReset().mockResolvedValue({ error: null })
  mockRemove.mockReset().mockResolvedValue()
  mockBills.mockReset().mockResolvedValue([])
  mockRpc.mockReset().mockResolvedValue({ data: { id: 'p1', currency_code: 'EUR' }, error: null })
  groupsListCache.set(GROUPS_LIST_CACHE_KEY, [GROUPS.g1])
  groupViewCache.set('g1', { group: GROUPS.g1, allMembers: MEMBERS.g1, categories: CATEGORIES.g1 })
  URL.createObjectURL = vi.fn(() => 'blob:photo')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  clearQueue()
  clearAllLruCaches()
  clearHandoff()
  clearUnfinished()
  window.matchMedia = originalMatchMedia
  localStorage.clear()
})

describe('FloatingBillButtons, NoBillOpen & ScanReceiptButton: multiple receipts (black-box)', () => {
  it('Upload a receipt on computer accepts multiple files and carries valid ones to the new bill page', async () => {
    setComputer(true)
    const { container } = renderApp(['/groups/g1'])

    const input = container.querySelector('input[type="file"]')
    expect(input).toHaveAttribute('multiple')

    fireEvent.change(input, {
      target: { files: [photo('one.jpg'), photo('two.pdf', 'application/pdf')] },
    })

    await screen.findByText('What are they?')
    expect(screen.getByRole('button', { name: 'Scan 2 receipts' })).toBeInTheDocument()
  })

  it('Upload a receipt on computer skips invalid files, names them, and still carries the good ones', async () => {
    setComputer(true)
    const { container } = renderApp(['/groups/g1'])
    const input = container.querySelector('input[type="file"]')

    fireEvent.change(input, {
      target: { files: [photo('good.jpg'), photo('bad.svg', 'image/svg+xml')] },
    })

    await screen.findByText(/bad\.svg/)
    expect(await screen.findByRole('button', { name: /^Scan with/ })).toBeInTheDocument()
  })

  it('No bill open drop pane on computer takes multiple dropped receipts', async () => {
    setComputer(true)
    renderApp(['/groups/g1'])
    const emptyPane = screen.getByText('No bill open')

    fireEvent.drop(emptyPane, {
      dataTransfer: {
        types: ['Files'],
        files: [photo('1.jpg'), photo('2.jpg'), photo('3.jpg')],
      },
    })

    await screen.findByText('What are they?')
    expect(screen.getByRole('button', { name: 'Scan 3 receipts' })).toBeInTheDocument()
  })

  it('No bill open drop pane reports invalid files and still opens good ones', async () => {
    setComputer(true)
    renderApp(['/groups/g1'])
    const emptyPane = screen.getByText('No bill open')

    fireEvent.drop(emptyPane, {
      dataTransfer: {
        types: ['Files'],
        files: [photo('1.jpg'), photo('2.jpg'), photo('logo.svg', 'image/svg+xml')],
      },
    })

    await screen.findByText('What are they?')
    expect(screen.getByRole('button', { name: 'Scan 2 receipts' })).toBeInTheDocument()
    expect(screen.getByText(/logo\.svg/)).toBeInTheDocument()
  })

  it('corner button appends a new receipt to the end of an active bill-for-each queue', async () => {
    const user = userEvent.setup()
    setComputer(true)
    mockParse.mockImplementation(() => new Promise(() => {}))
    const first = renderApp(['/groups/g1/bills/new'])
    await screen.findByLabelText('Category')

    const newBillInput = screen.getByLabelText('Receipt file')
    fireEvent.change(newBillInput, { target: { files: [photo('1.jpg'), photo('2.jpg')] } })
    await screen.findByText('What are they?')
    await user.click(screen.getByRole('button', { name: 'Scan 2 receipts' }))
    await screen.findByRole('button', { name: 'Receipt 1, now' })

    // Navigate away while the queue stays in memory.
    first.unmount()

    const second = renderApp(['/groups/g1'])
    const uploadInput = second.container.querySelector('input[type="file"]')
    fireEvent.change(uploadInput, { target: { files: [photo('3.jpg')] } })

    expect(await screen.findByRole('button', { name: /^Receipt 3/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Receipt 1/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Receipt 2/ })).toBeInTheDocument()
    second.unmount()
  })

  it('keeps ScanReceiptButton on an existing bill single-file only', () => {
    const { container } = render(
      <MemoryRouter>
        <ScanReceiptButton scanning={false} setScanning={vi.fn()} onScanned={vi.fn()} onError={vi.fn()} />
      </MemoryRouter>
    )
    const inputs = Array.from(container.querySelectorAll('input[type="file"]'))
    expect(inputs.length).toBeGreaterThan(0)
    for (const input of inputs) {
      expect(input).not.toHaveAttribute('multiple')
    }
  })
})
