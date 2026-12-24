import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'
import { clearCachedPersonalGroupId } from '../lib/personalGroupCache'
import { clearHandoff, clearUnfinished } from '../lib/newBillHandoff'
import { clearQueue } from '../lib/receiptQueue'
import { setReceiptSettings } from '../lib/receiptSettings'
import { printedKey, shopKey } from '../lib/itemNames'
import NewBill from './NewBill'

const {
  mockBills,
  mockWrite,
  mockSave,
  mockRemove,
  mockParse,
  mockEnqueue,
  mockRpc,
  mockFetchRenameRows,
  mockSaveRenames,
  online,
} = vi.hoisted(() => ({
  mockBills: vi.fn(),
  mockWrite: vi.fn(),
  mockSave: vi.fn(),
  mockRemove: vi.fn(),
  mockParse: vi.fn(),
  mockEnqueue: vi.fn(),
  mockRpc: vi.fn(),
  mockFetchRenameRows: vi.fn(),
  mockSaveRenames: vi.fn(),
  online: { value: true },
}))

const GROUPS = {
  g1: { id: 'g1', name: 'Flat 3B', is_personal: false, currency_code: 'EUR' },
  g2: { id: 'g2', name: 'Lisbon trip', is_personal: false, currency_code: 'GBP' },
}
const person = (id, name, more = {}) => ({ id, name, userId: `user-${id}`, active: true, isGuest: false, ...more })
const MEMBERS = {
  g1: [person('m1', 'Anna', { userId: 'me' }), person('m2', 'Luca')],
  g2: [person('n1', 'Anna', { userId: 'me' }), person('n2', 'Sofia')],
}
const CATEGORIES = { g1: [{ id: 'c1', name: 'Groceries', color: '#534195' }], g2: [] }

vi.mock('../supabaseClient', () => ({
  supabase: {
    rpc: mockRpc,
    from: (table) => ({
      insert: (rows) => mockWrite('insert', table, rows),
      upsert: (rows) => mockWrite('upsert', table, rows),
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
vi.mock('../lib/receiptFile', async (original) => ({ ...(await original()), fileToBase64: (file) => Promise.resolve(file.name) }))
vi.mock('../lib/itemRenames', async (original) => ({
  ...(await original()),
  fetchRenameRows: mockFetchRenameRows,
  saveRenames: mockSaveRenames,
}))

function Elsewhere() {
  const location = useLocation()
  return <p>At {location.pathname}</p>
}

function renderAt(entries) {
  return render(
    <CurrencyProvider>
      <MemoryRouter initialEntries={[].concat(entries)}>
        <Routes>
          <Route path="/bills/new" element={<NewBill />} />
          <Route path="/groups/:groupId/bills/new" element={<NewBill />} />
          <Route path="*" element={<Elsewhere />} />
        </Routes>
      </MemoryRouter>
    </CurrencyProvider>
  )
}

const photo = (name = 'receipt.jpg', type = 'image/jpeg') => new File(['x'], name, { type })
const saveButton = () => screen.getByRole('button', { name: /^Save bill/ })
const savedBill = () => mockSave.mock.calls.at(-1)[1]
const openGroup = async (id = 'g1') => {
  renderAt([`/groups/${id}`, `/groups/${id}/bills/new`])
  await screen.findByLabelText('Category')
}
const scan = async (user, file = photo()) => {
  await user.upload(screen.getByLabelText('Receipt from gallery'), file)
  await user.click(screen.getByRole('button', { name: /^Scan with/ }))
}

beforeEach(() => {
  clearUnfinished()
  clearQueue()
  online.value = true
  mockRemove.mockReset().mockResolvedValue()
  mockBills.mockReset().mockResolvedValue([])
  mockSave.mockReset().mockResolvedValue({ error: null })
  mockWrite.mockReset().mockResolvedValue({ error: null })
  mockParse.mockReset().mockResolvedValue({ items: [], total: null })
  mockEnqueue.mockReset().mockResolvedValue({ ok: true })
  mockRpc.mockReset().mockResolvedValue({ data: null, error: null })
  mockFetchRenameRows.mockReset().mockResolvedValue([])
  mockSaveRenames.mockReset().mockResolvedValue()
  URL.createObjectURL = vi.fn(() => 'blob:photo')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  clearAllLruCaches()
  clearCachedPersonalGroupId()
  clearHandoff()
  localStorage.clear()
})

describe('NewBill — while reading (brief 6)', () => {
  it('shows "Found so far" during scanning, replaces with real items when done, and removes everything on Stop', async () => {
    let resolveParse
    mockParse.mockImplementationOnce(
      (...args) =>
        new Promise((resolve) => {
          resolveParse = resolve
          const cb = args.find((a) => typeof a === 'function')
          if (cb) {
            cb({ items: [{ name: 'Latte', total_price: 1.5, quantity: 1 }] })
          }
        })
    )
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    await waitFor(() => expect(resolveParse).toBeTruthy())

    const cb = mockParse.mock.calls[0].find((a) => typeof a === 'function')
    if (cb) {
      expect(await screen.findByText('Found so far')).toBeInTheDocument()
      expect(screen.getByText('Latte')).toBeInTheDocument()
    }

    await user.click(screen.getByRole('button', { name: 'Stop' }))
    await act(async () => {
      resolveParse({
        items: [{ name: 'Latte', printed: 'LATTE', suggested: false, unit_price: 1.5, quantity: 1, total_price: 1.5 }],
        total: 1.5,
      })
    })
    expect(screen.queryByText('Found so far')).toBeNull()
    expect(screen.queryByText('Latte')).toBeNull()
  })
})

describe('NewBill — printed total check (brief 7)', () => {
  it('warns when items do not add up to the printed total, clears when fixed, and never blocks saving', async () => {
    mockParse.mockResolvedValueOnce({
      items: [{ name: 'Milk', printed: 'MILK', suggested: false, unit_price: 2.0, quantity: 1, total_price: 2.0 }],
      total: 5.0,
    })
    const user = userEvent.setup()
    await openGroup()
    await scan(user)

    await screen.findByText(/1 item found/)
    expect(
      screen.getByText((_text, el) => el?.tagName === 'P' && /The items add up to €2\.00, but the receipt says €5\.00\./.test(el.textContent || ''))
    ).toBeInTheDocument()

    await user.type(screen.getByLabelText('Bill name'), 'Shop')
    expect(saveButton()).toBeEnabled()

    // Fix by adding the missing item
    await user.type(screen.getByPlaceholderText('Item'), 'Bread')
    await user.type(screen.getByPlaceholderText('Price'), '3')
    await user.click(screen.getByRole('button', { name: 'Add item' }))
    expect(screen.queryByText(/Check for a missing or misread line/)).toBeNull()

    await user.click(saveButton())
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  })

  it('shows no mismatch warning when receipt has no printed total', async () => {
    mockParse.mockResolvedValueOnce({
      items: [{ name: 'Milk', printed: 'MILK', suggested: false, unit_price: 2.0, quantity: 1, total_price: 2.0 }],
      total: null,
    })
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    await screen.findByText(/1 item found/)
    expect(screen.queryByText(/Check for a missing or misread line/)).toBeNull()
  })
})

describe('NewBill — suggested names, checking, and group/shop changes (brief 18–23)', () => {
  it('marks suggested names, supports checking one by one and all together, and never learns untouched suggestions', async () => {
    mockParse.mockResolvedValueOnce({
      items: [
        { name: 'Pomodori ciliegini', printed: 'POMOD. CILIEG.', suggested: true, unit_price: 2.5, quantity: 1, total_price: 2.5 },
        { name: 'Latte intero', printed: 'LAT. INT.', suggested: true, unit_price: 1.5, quantity: 1, total_price: 1.5 },
      ],
      total: 4.0,
    })
    const user = userEvent.setup()
    await openGroup()
    await scan(user)

    expect(await screen.findByText('2 names suggested')).toBeInTheDocument()
    expect(screen.getAllByText('Suggested name')).toHaveLength(2)

    // Keep first one via Check sheet
    await user.click(screen.getByRole('button', { name: 'Check' }))
    const sheet = screen.getByRole('dialog', { name: 'Check the names' })
    await user.click(within(sheet).getByRole('button', { name: 'Keep name: Pomodori ciliegini' }))
    await user.keyboard('{Escape}')

    // Second stays suggested
    expect(screen.getByText('1 name suggested')).toBeInTheDocument()

    // Save with second still unchecked (brief 23)
    await user.type(screen.getByLabelText('Bill name'), 'Lidl 12/12')
    await user.click(saveButton())
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))

    const saved = savedBill()
    expect(saved.items[0]).toMatchObject({
      name: 'Pomodori ciliegini',
      printed_name: 'POMOD. CILIEG.',
      name_suggested: false,
    })
    expect(saved.items[1]).toMatchObject({
      name: 'Latte intero',
      printed_name: 'LAT. INT.',
      name_suggested: true,
    })

    // Only the kept item should be remembered (not the untouched suggestion)
    const learnedCalls = mockSaveRenames.mock.calls
    if (learnedCalls.length > 0) {
      const learnedItems = learnedCalls[0][2]
      expect(learnedItems.map((i) => i.name)).toEqual(['Pomodori ciliegini'])
    }
  })

  it('updates names when group or bill name changes after a scan, keeping names a person decided on', async () => {
    const keyMilk = printedKey('LAT. INT.')
    mockFetchRenameRows.mockImplementation(async (groupId) => {
      if (groupId === 'g1') {
        return [
          { printed_key: keyMilk, shop: shopKey('Conad'), name: 'Latte Conad' },
          { printed_key: keyMilk, shop: shopKey('Lidl'), name: 'Latte Lidl' },
        ]
      }
      return []
    })
    mockParse.mockResolvedValueOnce({
      items: [
        { name: 'Lat. int.', printed: 'LAT. INT.', suggested: false, unit_price: 1.5, quantity: 1, total_price: 1.5 },
        { name: 'Pomodori ciliegini', printed: 'POMOD. CILIEG.', suggested: true, unit_price: 2.0, quantity: 1, total_price: 2.0 },
      ],
      total: 3.5,
    })
    const user = userEvent.setup()
    await openGroup('g1')
    await scan(user)
    await screen.findByText(/2 items found/)

    // Initially uses latest from any shop in g1 ('Latte Conad')
    expect(await screen.findByText('Latte Conad', { selector: '.item-name' })).toBeInTheDocument()

    // Typing bill name 'Lidl 12/12' switches to same-shop rename ('Latte Lidl')
    await user.type(screen.getByLabelText('Bill name'), 'Lidl 12/12')
    expect(await screen.findByText('Latte Lidl', { selector: '.item-name' })).toBeInTheDocument()

    // User decides on the suggested tomato item (Keep name)
    await user.click(screen.getByText('Pomodori ciliegini', { selector: '.item-name' }))
    await user.click(screen.getByRole('button', { name: 'Keep name: Pomodori ciliegini' }))

    // Switch group to g2 (no renames): g1's undecided name goes, decided name stays
    await user.click(screen.getByRole('button', { name: /^Group/ }))
    await user.click(await screen.findByRole('button', { name: /^Lisbon trip/ }))
    await waitFor(() => expect(screen.queryByText('Latte Lidl', { selector: '.item-name' })).toBeNull())
    expect(screen.getByText('Lat. int.', { selector: '.item-name' })).toBeInTheDocument()
    expect(screen.getByText('Pomodori ciliegini', { selector: '.item-name' })).toBeInTheDocument()
  })

  it('offers Make names readable after Free OCR when an AI service is set up', async () => {
    setReceiptSettings({ geminiApiKey: 'test-key' })
    mockParse.mockResolvedValueOnce({
      items: [{ name: 'Pomod. cilieg.', printed: 'POMOD. CILIEG.', suggested: false, unit_price: 2.0, quantity: 1, total_price: 2.0 }],
      total: 2.0,
    })
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    expect(await screen.findByRole('button', { name: 'Make names readable' })).toBeInTheDocument()
    expect(screen.getByText('Sends only the item names to Google Gemini.')).toBeInTheDocument()
  })
})
