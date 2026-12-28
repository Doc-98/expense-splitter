import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'
import { clearCachedPersonalGroupId } from '../lib/personalGroupCache'
import { clearHandoff, clearUnfinished } from '../lib/newBillHandoff'
import { clearQueue } from '../lib/receiptQueue'
import NewBill from './NewBill'
import { InkContext } from '../context/InkContext'

const { mockBills, mockWrite, mockSave, mockRemove, mockParse, mockPast, mockSaveRenames, mockRenameRows, mockSuggest, mockEnqueue, mockRpc, online } = vi.hoisted(() => ({
  mockBills: vi.fn(),
  mockWrite: vi.fn(),
  mockSave: vi.fn(),
  mockRemove: vi.fn(),
  mockParse: vi.fn(),
  mockPast: vi.fn(async () => []),
  mockSaveRenames: vi.fn(),
  mockRenameRows: vi.fn(),
  mockSuggest: vi.fn(),
  mockEnqueue: vi.fn(),
  mockRpc: vi.fn(),
  online: { value: true },
}))

const GROUPS = {
  g1: { id: 'g1', name: 'Flat 3B', is_personal: false, currency_code: 'EUR' },
  g2: { id: 'g2', name: 'Lisbon trip', is_personal: false, currency_code: 'GBP' },
  p1: { id: 'p1', name: 'Personal', is_personal: true, currency_code: 'EUR' },
}
const person = (id, name, more = {}) => ({ id, name, userId: `user-${id}`, active: true, isGuest: false, ...more })
const MEMBERS = {
  g1: [person('m1', 'Anna', { userId: 'me' }), person('m2', 'Luca'), person('m3', 'Marta', { active: false })],
  g2: [person('n1', 'Anna', { userId: 'me' }), person('n2', 'Sofia')],
  p1: [person('p-me', 'Anna', { userId: 'me' })],
}
const CATEGORIES = { g1: [{ id: 'c1', name: 'Groceries', color: '#534195' }], g2: [], p1: [] }

vi.mock('../lib/readablePhoto', () => ({}))
vi.mock('../supabaseClient', () => ({
  supabase: {
    rpc: mockRpc,
    from: (table) => ({
      insert: (rows) => mockWrite('insert', table, rows),
      delete: () => ({ eq: (_c, id) => mockWrite('delete', table, id) }),
      select: () => ({ eq: (_c, id) => ({ single: () => Promise.resolve({ data: GROUPS[id], error: null }) }) }),
    }),
  },
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../lib/onlineStatus', async (original) => ({
  ...(await original()),
  useOnlineStatus: () => ({ isOnline: online.value }),
}))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: (id) => Promise.resolve(MEMBERS[id]) }))
vi.mock('../lib/categories', () => ({ fetchCategories: (id) => Promise.resolve(CATEGORIES[id]) }))
vi.mock('../lib/groupViewSnapshot', async (original) => ({ ...(await original()), fetchGroupBills: mockBills }))
vi.mock('../lib/groupsList', async (original) => ({
  ...(await original()),
  fetchMyGroups: () => Promise.resolve([GROUPS.g1, GROUPS.g2]),
}))
vi.mock('../lib/newBill', async (original) => ({ ...(await original()), saveNewBill: mockSave, removeNewBill: mockRemove }))
vi.mock('../lib/offlineOutbox', () => ({ enqueueBillDraft: mockEnqueue }))
vi.mock('../lib/receipt-parsing', async (original) => ({ ...(await original()), parseReceipt: mockParse }))
vi.mock('../lib/fetchPastCategories', () => ({ fetchPastCategories: mockPast }))
vi.mock('../lib/itemRenames', () => ({ fetchRenames: async () => new Map(), fetchRenameRows: mockRenameRows, saveRenames: mockSaveRenames }))
vi.mock('../lib/receipt-parsing/suggestNames', () => ({ namingServiceName: () => 'Google Gemini', suggestNames: mockSuggest }))
vi.mock('../lib/receiptFile', async (original) => ({ ...(await original()), fileToBase64: (file) => Promise.resolve(file.name) }))

function Elsewhere() {
  const location = useLocation()
  return (
    <div>
      <p>At {location.pathname}</p>
      <p>{location.state?.notice}</p>
    </div>
  )
}

const spill = vi.fn()

function renderAt(entries) {
  return render(
    <CurrencyProvider>
      <InkContext.Provider value={{ covering: false, spill }}>
        <MemoryRouter initialEntries={[].concat(entries)}>
          <Routes>
            <Route path="/bills/new" element={<NewBill />} />
            <Route path="/groups/:groupId/bills/new" element={<NewBill />} />
            <Route path="*" element={<Elsewhere />} />
          </Routes>
        </MemoryRouter>
      </InkContext.Provider>
    </CurrencyProvider>
  )
}

beforeEach(() => {
  clearUnfinished()
  clearQueue()
  online.value = true
  mockRemove.mockReset().mockResolvedValue()
  mockBills.mockReset().mockResolvedValue([])
  mockSave.mockReset().mockResolvedValue({ error: null })
  mockParse.mockReset().mockResolvedValue({ items: [] })
  mockSaveRenames.mockReset()
  mockRenameRows.mockReset().mockResolvedValue([])
  mockSuggest.mockReset()
  mockEnqueue.mockReset().mockResolvedValue({ ok: true })
  mockRpc.mockReset().mockResolvedValue({ data: { id: 'p1', currency_code: 'EUR' }, error: null })
  spill.mockReset().mockImplementation(({ onCovered }) => onCovered())
  URL.createObjectURL = vi.fn(() => 'blob:photo')
  URL.revokeObjectURL = vi.fn()
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

afterEach(() => {
  clearAllLruCaches()
  clearCachedPersonalGroupId()
  clearHandoff()
  localStorage.clear()
  delete window.matchMedia
})

describe('NewBill offline ink (black-box)', () => {
  it('spills ink mentioning "Saved offline" when saving a bill offline', async () => {
    const user = userEvent.setup()
    const { rerender } = renderAt(['/groups/g1', '/groups/g1/bills/new'])
    await screen.findByLabelText('Category')

    const titleInput = screen.getByLabelText(/bill name/i)
    await user.type(titleInput, 'Corner bakery')

    const amountInput = screen.getByLabelText(/total|amount/i)
    await user.type(amountInput, '12.40')

    // Go offline after the group/form is already loaded
    online.value = false
    rerender(
      <CurrencyProvider>
        <InkContext.Provider value={{ covering: false, spill }}>
          <MemoryRouter initialEntries={['/groups/g1', '/groups/g1/bills/new']}>
            <Routes>
              <Route path="/bills/new" element={<NewBill />} />
              <Route path="/groups/:groupId/bills/new" element={<NewBill />} />
              <Route path="*" element={<Elsewhere />} />
            </Routes>
          </MemoryRouter>
        </InkContext.Provider>
      </CurrencyProvider>
    )

    await user.click(screen.getByRole('button', { name: /^Save bill/ }))

    await waitFor(() => expect(spill).toHaveBeenCalledTimes(1))
    const call = spill.mock.calls[0][0]
    expect(`${call.caption ?? ''} ${call.title ?? ''}`).toMatch(/Saved offline/i)
  })
})
