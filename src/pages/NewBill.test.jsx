import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { groupViewCache } from '../lib/groupViewCache'
import { clearCachedPersonalGroupId } from '../lib/personalGroupCache'
import { clearHandoff, clearUnfinished } from '../lib/newBillHandoff'
import { recordGroupVisit } from '../lib/recentGroups'
import { toDateInputValue } from '../lib/billDate'
import { getReceiptSettings, setReceiptSettings } from '../lib/receiptSettings'
import { clearQueue, getQueue } from '../lib/receiptQueue'
import FloatingBillButtons from '../components/FloatingBillButtons'
import NewBill from './NewBill'
import { InkContext } from '../context/InkContext'
import { rememberListVisit } from '../lib/addedBill'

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
  g5: { id: 'g5', name: 'Five', is_personal: false, currency_code: 'EUR' },
  p1: { id: 'p1', name: 'Personal', is_personal: true, currency_code: 'EUR' },
}
const person = (id, name, more = {}) => ({ id, name, userId: `user-${id}`, active: true, isGuest: false, ...more })
const MEMBERS = {
  g1: [person('m1', 'Anna', { userId: 'me' }), person('m2', 'Luca'), person('m3', 'Marta', { active: false })],
  g2: [person('n1', 'Anna', { userId: 'me' }), person('n2', 'Sofia')],
  g5: ['Anna', 'Luca', 'Marta', 'Sam', 'Sofia'].map((name, i) => person(`f${i}`, name, i ? {} : { userId: 'me' })),
  p1: [person('p-me', 'Anna', { userId: 'me' })],
}
const CATEGORIES = { g1: [{ id: 'c1', name: 'Groceries', color: '#534195' }], g2: [], g5: [], p1: [] }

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
  const navigate = useNavigate()
  return (
    <div>
      <p>At {location.pathname}</p>
      <p>{location.state?.notice}</p>
      <button type="button" onClick={() => navigate(-1)}>
        Go back
      </button>
      <FloatingBillButtons groupId={location.pathname.split('/')[2]} />
    </div>
  )
}

function renderAt(entries, extra = null, options) {
  return render(
    <CurrencyProvider>
      <MemoryRouter initialEntries={[].concat(entries)}>
        {extra}
        <Routes>
          <Route path="/bills/new" element={<NewBill />} />
          <Route path="/groups/:groupId/bills/new" element={<NewBill />} />
          <Route path="*" element={<Elsewhere />} />
        </Routes>
      </MemoryRouter>
    </CurrencyProvider>,
    options
  )
}

const photo = (name = 'receipt.jpg', type = 'image/jpeg') => new File(['x'], name, { type })
// The group is there, with its people and categories.
const ready = () => screen.findByRole('button', { name: /^Category [^…]/ })
const tile = (label) => screen.getByRole('button', { name: new RegExp(`^${label} `) })
const drawerGone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
// Who pays is one tap; a category is on a wheel, and Done.
const choosePayer = async (user, name) => {
  await user.click(tile('Paid by'))
  await user.click(within(screen.getByRole('dialog', { name: 'Who paid?' })).getByRole('button', { name }))
  await drawerGone()
}
const chooseCategory = async (user, name) => {
  await user.click(tile('Category'))
  await user.click(screen.getByRole('option', { name }))
  await user.click(screen.getByRole('button', { name: 'Done' }))
  await drawerGone()
}
const writeNote = async (user, note) => {
  await user.click(tile('Note'))
  await user.type(screen.getByRole('textbox', { name: 'Note' }), note)
  await user.click(screen.getByRole('button', { name: 'Done' }))
  await drawerGone()
}
const splitTotal = async (user, amount) => {
  if (!screen.queryByLabelText('Amount')) await user.click(screen.getByRole('button', { name: /^(Split the total|One amount)/ }))
  await user.type(await screen.findByLabelText('Amount'), amount)
}
const fillIn = async (user, name, amount = '10') => {
  await user.type(screen.getByLabelText(/^Bill name/), name)
  await splitTotal(user, amount)
}
const listItems = async (user) => {
  if (screen.queryByRole('button', { name: 'Add an item' })) return
  await user.click(screen.getByRole('button', { name: /^(Split by item|List the items)/ }))
  await screen.findByRole('button', { name: 'Add an item' })
}
const addItem = async (user, name, price) => {
  await listItems(user)
  await user.click(screen.getByRole('button', { name: 'Add an item' }))
  await user.type(screen.getByLabelText('Item'), name)
  await user.type(screen.getByLabelText('Price'), price)
  await user.click(screen.getByRole('button', { name: /^Add · / }))
  await drawerGone()
}
const pickGroup = async (user, name) => {
  await user.click(await screen.findByRole('button', { name }))
  await drawerGone()
  await ready()
}
// Through the camera button by the items, then Gallery.
const addPhotos = async (user, files, source = 'gallery') => {
  await listItems(user)
  await user.click(screen.getByRole('button', { name: 'Scan a receipt' }))
  await user.upload(screen.getByLabelText(`Receipt from ${source}`), files)
}
const saveButton = () => screen.getByRole('button', { name: /^Save bill/ })
const savedBill = () => mockSave.mock.calls.at(-1)[1]
const openGroup = async (id = 'g1') => {
  renderAt([`/groups/${id}`, `/groups/${id}/bills/new`])
  await ready()
}
const SCANNED = [
  { name: 'Milk', unit_price: 1.29, quantity: 2, category: 'Groceries' },
  { name: 'Soap', unit_price: 1.95, quantity: 1 },
]
const scan = async (user, file = photo()) => {
  await addPhotos(user, file)
  await user.click(screen.getByRole('button', { name: /^Scan with/ }))
}

beforeEach(() => {
  clearUnfinished()
  clearQueue()
  online.value = true
  mockRemove.mockReset().mockResolvedValue()
  mockBills.mockReset().mockResolvedValue([])
  mockSave.mockReset().mockResolvedValue({ error: null })
  mockParse.mockReset().mockResolvedValue({ items: SCANNED })
  mockSaveRenames.mockReset()
  mockRenameRows.mockReset().mockResolvedValue([])
  mockSuggest.mockReset()
  mockEnqueue.mockReset().mockResolvedValue({ ok: true })
  mockRpc.mockReset().mockResolvedValue({ data: { id: 'p1', currency_code: 'EUR' }, error: null })
  URL.createObjectURL = vi.fn(() => 'blob:photo')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => {
  clearAllLruCaches()
  clearCachedPersonalGroupId()
  clearHandoff()
  localStorage.clear()
})

// Nearly 3 s by themselves, so more on a busy computer.
const SLOW = { timeout: 15_000 }

describe('New bill: typing it in', () => {
  it('saves a bill with an amount, paid by you and split with everyone active', async () => {
    const user = userEvent.setup()
    await openGroup()
    expect(saveButton()).toBeDisabled()
    await fillIn(user, ' Pizza night ', '30+8,50')
    expect(screen.getByRole('button', { name: 'You, €19.25, paid' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Luca, €19.25' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save bill · €38.50' }))

    // On a phone it lands on the group, where the bill drops into the list.
    await screen.findByText('At /groups/g1')
    const bill = savedBill()
    expect(bill).toMatchObject({ groupId: 'g1', title: 'Pizza night', paidBy: 'm1', createdBy: 'me', categoryId: null, defaultBuyerIds: null })
    expect(bill.items).toHaveLength(1)
    expect(bill.items[0]).toMatchObject({ name: 'Pizza night', total_price: 38.5, buyerIds: ['m1', 'm2'] })
    expect(toDateInputValue(bill.createdAt)).toBe(toDateInputValue(new Date()))
    // Back from there skips the form.
    await user.click(screen.getByRole('button', { name: 'Go back' }))
    expect(screen.getByText('At /groups/g1')).toBeInTheDocument()
  })

  it('opens the bill beside the list on a wide screen', async () => {
    window.matchMedia = (query) => ({ matches: query === '(min-width: 1024px)', addEventListener() {}, removeEventListener() {} })
    try {
      const user = userEvent.setup()
      await openGroup()
      await fillIn(user, 'Pizza')
      await user.click(saveButton())
      await screen.findByText(/^At \/groups\/g1\/bills\//)
      expect(screen.getByText(`At /groups/g1/bills/${savedBill().id}`)).toBeInTheDocument()
    } finally {
      delete window.matchMedia
    }
  })

  it('saves the payer, split, category, date and note chosen', SLOW, async () => {
    const user = userEvent.setup()
    await openGroup()
    await fillIn(user, 'Rent', '100')
    await choosePayer(user, 'Luca')
    await chooseCategory(user, 'Groceries')
    await user.click(screen.getByRole('button', { name: 'You, €50.00' }))
    expect(screen.getByText('All for Luca')).toBeInTheDocument()
    await writeNote(user, 'December')
    await user.click(tile('Date'))
    await user.click(screen.getByRole('button', { name: 'Open calendar' }))
    await user.click(screen.getByRole('button', { name: 'Previous month' }))
    await user.click(screen.getByRole('button', { name: /^12 / }))
    await drawerGone()
    await user.click(saveButton())

    await waitFor(() => expect(mockSave).toHaveBeenCalled())
    expect(savedBill()).toMatchObject({ paidBy: 'm2', payers: [], categoryId: 'c1', note: 'December', defaultBuyerIds: ['m2'] })
    expect(savedBill().items[0].buyerIds).toEqual(['m2'])
    const now = new Date()
    expect(toDateInputValue(savedBill().createdAt)).toBe(toDateInputValue(new Date(now.getFullYear(), now.getMonth() - 1, 12)))
  })

  it('saves what each one paid when several did, once it adds up', async () => {
    const user = userEvent.setup()
    await openGroup()
    await fillIn(user, 'Dinner', '50')
    await user.click(tile('Paid by'))
    await user.click(screen.getByRole('button', { name: 'More than one person paid' }))
    await user.click(screen.getByRole('button', { name: 'Luca' }))
    const yours = screen.getByLabelText('What You paid')
    expect(yours).toHaveValue('25.00')
    await user.clear(yours)
    await user.type(yours, '40')
    expect(screen.getByLabelText('What Luca paid')).toHaveValue('10.00')
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await drawerGone()
    expect(tile('Paid by')).toHaveTextContent('You and Luca')
    // One typed amount follows the total, the other doesn't.
    await user.clear(screen.getByLabelText('Amount'))
    await user.type(screen.getByLabelText('Amount'), '30')
    expect(screen.getByText("What each one paid doesn't add up to the total.")).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
    await user.clear(screen.getByLabelText('Amount'))
    await user.type(screen.getByLabelText('Amount'), '60')
    await user.click(saveButton())
    expect(savedBill()).toMatchObject({ paidBy: null, payers: [{ member_id: 'm1', amount: 40 }, { member_id: 'm2', amount: 20 }] })
  })

  it('says what is still missing, one thing at a time', async () => {
    const user = userEvent.setup()
    await openGroup()
    expect(screen.getByText('Choose how to split it.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Split the total/ }))
    await waitFor(() => expect(screen.getByLabelText('Amount')).toHaveFocus())
    expect(screen.getByText('Type how much it was.')).toBeInTheDocument()
    await user.keyboard('9')
    expect(screen.getByText('Give the bill a name to save it.')).toBeInTheDocument()
    await user.type(screen.getByLabelText(/^Bill name/), 'Tram')
    expect(screen.queryByText('Give the bill a name to save it.')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Split by item' }))
    expect(screen.getByText('Add an item, or scan the receipt.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Split the total' }))
    await user.type(screen.getByLabelText('Amount'), '{Enter}')
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
    expect(savedBill().items.map((i) => i.total_price)).toEqual([9])
  })

  it("won't save an amount it can't read", async () => {
    const user = userEvent.setup()
    await openGroup()
    await fillIn(user, 'Pizza', '12,,')
    expect(saveButton()).toBeDisabled()
    expect(screen.getByText("That amount isn't a number.")).toBeInTheDocument()
  })

  it('saves once on a double tap, and keeps everything to try again after a failure', async () => {
    let answer
    mockSave.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const user = userEvent.setup()
    await openGroup()
    await fillIn(user, 'Pizza')
    const button = saveButton()
    fireEvent.click(button)
    fireEvent.click(button)
    expect(mockSave).toHaveBeenCalledTimes(1)
    await act(async () => answer({ error: "Couldn't save this bill: busy" }))
    expect(screen.getByText("Couldn't save this bill: busy")).toBeInTheDocument()
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('Pizza')

    await user.click(saveButton())
    expect(mockSave).toHaveBeenCalledTimes(2)
    const [first, second] = mockSave.mock.calls
    expect(second[1].id).toBe(first[1].id)
    expect(first[2]).toEqual({ retry: false })
    expect(second[2]).toEqual({ retry: true })
  })

  it('removes a partly saved bill, and saves exactly one on the next try', async () => {
    const { saveNewBill } = await vi.importActual('../lib/newBill')
    mockSave.mockImplementation(saveNewBill)
    const saved = { bills: [], items: [], item_shares: [] }
    let failing = true
    mockWrite.mockImplementation(async (op, table, value) => {
      if (op === 'delete') saved[table] = saved[table].filter((row) => row.id !== value)
      else if (table === 'items' && failing) {
        failing = false
        return { error: { message: 'items insert failed' } }
      } else saved[table].push(...[].concat(value))
      return { error: null }
    })
    const user = userEvent.setup()
    await openGroup()
    await fillIn(user, 'Hardware', '25')
    await user.click(saveButton())
    expect(await screen.findByText(/items insert failed/)).toBeInTheDocument()
    expect(screen.getByLabelText('Amount')).toHaveValue('25')
    expect(saved.bills).toEqual([])

    await user.click(saveButton())
    await screen.findByText('At /groups/g1')
    expect(saved.bills).toHaveLength(1)
    expect(saved.items.map((i) => i.total_price)).toEqual([25])
    expect(saved.item_shares.map((s) => s.member_id)).toEqual(['m1', 'm2'])
  })

  it("won't save an amount nobody shares", async () => {
    const user = userEvent.setup()
    await openGroup()
    await fillIn(user, 'Unassigned')
    await user.click(screen.getByRole('button', { name: /^You, / }))
    await user.click(screen.getByRole('button', { name: /^Luca, / }))
    expect(screen.getByText('Nobody shares it yet')).toBeInTheDocument()
    expect(screen.getByText('Choose who shares it.')).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
  })

  it('takes everyone out, or brings them back, with one tap from five people', async () => {
    const user = userEvent.setup()
    await openGroup('g5')
    await splitTotal(user, '48')
    expect(screen.getByText('Split 5 ways')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Leave everyone out' }))
    expect(screen.getByText('Nobody shares it yet')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Bring everyone in' }))
    expect(screen.getByText('Split 5 ways')).toBeInTheDocument()
  })

  it('starts on the category the last bill of that name had, until you pick one', async () => {
    mockBills.mockResolvedValue([{ id: 'b1', title: 'Caffè Roma', category_id: 'c1', created_at: '2026-12-01', items: [] }])
    const user = userEvent.setup()
    await openGroup()
    expect(tile('Category')).toHaveTextContent('No category')
    await fillIn(user, 'caffe roma')
    await waitFor(() => expect(tile('Category')).toHaveTextContent('Groceries'))
    await chooseCategory(user, 'No category')
    await user.type(screen.getByLabelText(/^Bill name/), ' ')
    expect(tile('Category')).toHaveTextContent('No category')
    await user.click(saveButton())
    expect(savedBill().categoryId).toBeNull()
  })

  it('keeps both ways of entering it while you switch between them', async () => {
    const user = userEvent.setup()
    await openGroup()
    await fillIn(user, 'Shop', '5')
    await user.click(screen.getByRole('button', { name: 'Split by item' }))
    expect(screen.getByText('The items should add up to the €5.00 you typed.')).toBeInTheDocument()
    await addItem(user, 'Bread', '2.5')
    expect(screen.getByText('€2.50 of the €5.00 you typed is still to add.')).toBeInTheDocument()
    // One amount again: what the items come to, with the items still there.
    await user.click(screen.getByRole('button', { name: 'Split the total' }))
    expect(screen.getByLabelText('Amount')).toHaveValue('2.50')
    expect(screen.getByText('Your 1 item will be back if you switch to Split by item.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Split by item' }))
    await addItem(user, 'Milk', '1')
    await press(user, 'Save bill · €3.50')
    expect(savedBill().items.map((i) => [i.name, i.total_price])).toEqual([['Bread', 2.5], ['Milk', 1]])
  })

  it('keeps the people and the category for another item', async () => {
    const user = userEvent.setup()
    await openGroup()
    await user.type(screen.getByLabelText(/^Bill name/), 'Shop')
    await listItems(user)
    await press(user, 'Add an item')
    const sheet = within(screen.getByRole('dialog', { name: 'New item' }))
    await user.type(sheet.getByLabelText('Item'), 'Beer')
    await user.type(sheet.getByLabelText('Price'), '2')
    await user.click(sheet.getByRole('button', { name: 'One more' }))
    await user.click(sheet.getByRole('button', { name: 'Just me' }))
    await user.click(sheet.getByRole('button', { name: 'Groceries' }))
    await user.click(sheet.getByRole('button', { name: 'Add another' }))
    expect(sheet.getByLabelText('Item')).toHaveFocus()
    await user.keyboard('Wine')
    await user.type(sheet.getByLabelText('Price'), '7{Enter}')
    await user.keyboard('{Escape}')
    await drawerGone()
    await user.click(saveButton())
    expect(savedBill().items).toMatchObject([
      { name: 'Beer', quantity: 2, total_price: 4, category_id: 'c1', buyerIds: ['m1'] },
      { name: 'Wine', quantity: 1, total_price: 7, category_id: 'c1', buyerIds: ['m1'] },
    ])
  })

  it('takes somebody off every item with one tap, and puts them back on all', async () => {
    const user = userEvent.setup()
    await openGroup()
    await user.type(screen.getByLabelText(/^Bill name/), 'Shop')
    await addItem(user, 'Bread', '2')
    await addItem(user, 'Milk', '1')
    await user.click(screen.getByRole('button', { name: 'Luca, €1.50' }))
    expect(screen.getByRole('button', { name: 'You, €3.00, paid' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Luca, not sharing it' })).toHaveAttribute('aria-pressed', 'false')
    await user.click(screen.getByRole('button', { name: 'Luca, not sharing it' }))
    await user.click(saveButton())
    expect(savedBill().items.map((i) => i.buyerIds)).toEqual([['m1', 'm2'], ['m1', 'm2']])
  })
})

describe('New bill: choosing the group', () => {
  it('asks for one from the main page, last used first, and shows its currency', async () => {
    recordGroupVisit('g2')
    const user = userEvent.setup()
    renderAt(['/', '/bills/new'])
    expect(screen.getByText('Choose a group to save this bill.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Paid by/ })).toBeNull()
    // By itself, once the page is there.
    const sheet = await screen.findByRole('dialog', { name: 'Which group?' })
    await within(sheet).findByText('Flat 3B')
    expect(within(sheet).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Lisbon trip Last used',
      'Flat 3B ',
      'Personal Just you',
    ])
    await pickGroup(user, /^Lisbon trip/)
    await fillIn(user, 'Tram', '3')
    await user.click(screen.getByRole('button', { name: 'Save bill · £3.00' }))
    expect(savedBill()).toMatchObject({ groupId: 'g2', paidBy: 'n1' })
  })

  it('opens Personal with no payer or split to pick', async () => {
    const user = userEvent.setup()
    renderAt('/bills/new')
    await pickGroup(user, /^Personal/)
    expect(screen.queryByRole('button', { name: /^Paid by/ })).toBeNull()
    expect(screen.queryByText('How do you want to split it?')).toBeNull()
    expect(screen.getByRole('group', { name: 'How to enter it' })).toHaveTextContent('One amountList the items')
    await fillIn(user, 'Book', '9')
    await user.click(saveButton())
    expect(savedBill()).toMatchObject({ groupId: 'p1', paidBy: 'p-me' })
    expect(savedBill().items[0].buyerIds).toEqual(['p-me'])
  })

  it("drops the old group's payer, split and categories when it changes", async () => {
    const user = userEvent.setup()
    await openGroup()
    await choosePayer(user, 'Luca')
    await chooseCategory(user, 'Groceries')
    await scan(user)
    await screen.findByText('2 items found with Free OCR')
    await user.click(screen.getByRole('button', { name: /^Group/ }))
    await user.click(await screen.findByRole('button', { name: /^Lisbon trip/ }))
    await screen.findByRole('button', { name: /^Sofia, / })
    await user.type(screen.getByLabelText(/^Bill name/), 'Shop')
    await user.click(saveButton())
    expect(savedBill()).toMatchObject({ groupId: 'g2', paidBy: 'n1', categoryId: null })
    expect(savedBill().items.map((i) => [i.category_id, i.buyerIds])).toEqual([
      [null, ['n1', 'n2']],
      [null, ['n1', 'n2']],
    ])
  })
})

describe('New bill: scanning', () => {
  it('reads the photo into items, leaving the name and date to you', async () => {
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    await screen.findByText('2 items found with Free OCR')
    expect(mockParse.mock.calls[0].slice(3, 5)).toEqual([['Groceries'], 'spatial'])
    expect(mockPast).toHaveBeenLastCalledWith('g1', CATEGORIES.g1)
    expect(screen.getByRole('button', { name: 'View full photo' })).toBeInTheDocument()
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Save bill · €4.53' })).toBeDisabled()
    await user.type(screen.getByLabelText(/^Bill name/), 'Shop')
    await user.click(saveButton())
    expect(savedBill().items.map((i) => [i.name, i.total_price, i.category_id])).toEqual([['Milk', 2.58, 'c1'], ['Soap', 1.95, null]])
  })

  describe('names', () => {
    const NAMED = [
      { name: 'Pomodori ciliegini', printed: 'POMOD. CILIEG.', suggested: true, unit_price: 1, quantity: 1 },
      { name: 'Detersivo piatti', printed: 'DET PIATTI', suggested: true, unit_price: 2, quantity: 1 },
      { name: 'Frutti rossi', printed: 'FR ROSSA', suggested: false, unit_price: 3, quantity: 1 },
    ]
    const remembered = () => mockSaveRenames.mock.calls.at(-1)[2].map((it) => [it.printed_name, it.name])

    it('checks suggested names one by one, and saves what was decided', async () => {
      mockParse.mockResolvedValueOnce({ items: NAMED })
      const user = userEvent.setup()
      await openGroup()
      await scan(user)
      expect(await screen.findByText('2 names suggested')).toBeInTheDocument()
      // From the item's own sheet...
      await user.click(screen.getByRole('button', { name: /^Pomodori/ }))
      expect(screen.getByText('POMOD. CILIEG.')).toBeInTheDocument()
      await press(user, 'Use the printed name')
      await press(user, 'Done')
      await drawerGone()
      expect(screen.getByText('1 name suggested')).toBeInTheDocument()
      // ...where Done also says a suggestion is fine as it is...
      await user.click(screen.getByRole('button', { name: /^Detersivo/ }))
      await press(user, 'Done')
      await drawerGone()
      expect(screen.queryByText(/suggested/i)).toBeNull()
      await user.type(screen.getByLabelText(/^Bill name/), 'Lidl')
      expect(mockSaveRenames).not.toHaveBeenCalled()
      await user.click(saveButton())
      expect(savedBill().items.map((i) => [i.name, i.printed_name, i.name_suggested])).toEqual([
        ['Pomod. cilieg.', 'POMOD. CILIEG.', false],
        ['Detersivo piatti', 'DET PIATTI', false],
        ['Frutti rossi', 'FR ROSSA', false],
      ])
      await waitFor(() => expect(mockSaveRenames).toHaveBeenCalled())
      expect(mockSaveRenames.mock.calls[0].slice(0, 2)).toEqual(['g1', 'Lidl'])
      expect(remembered()).toEqual([['POMOD. CILIEG.', 'Pomod. cilieg.'], ['DET PIATTI', 'Detersivo piatti']])
    })

    it.each([
      ['Keep all', ['Pomodori ciliegini', 'Detersivo piatti', 'Frutti rossi']],
      ['Use all printed', ['Pomod. cilieg.', 'Det piatti', 'Frutti rossi']],
    ])('settles them all at once with "%s"', async (button, names) => {
      mockParse.mockResolvedValueOnce({ items: NAMED })
      const user = userEvent.setup()
      await openGroup()
      await scan(user)
      await user.click(await screen.findByRole('button', { name: 'Check' }))
      const sheet = screen.getByRole('dialog', { name: 'Check the names' })
      expect(within(sheet).queryByText('Frutti rossi')).toBeNull()
      await user.click(within(sheet).getByRole('button', { name: button }))
      expect(screen.queryByRole('dialog')).toBeNull()
      await user.type(screen.getByLabelText(/^Bill name/), 'Lidl')
      await user.click(saveButton())
      expect(savedBill().items.map((i) => i.name)).toEqual(names)
      expect(savedBill().items.some((i) => i.name_suggested)).toBe(false)
    })

    it('leaves names nobody looked at as suggestions, and learns nothing from them', async () => {
      mockParse.mockResolvedValueOnce({ items: NAMED })
      const user = userEvent.setup()
      await openGroup()
      await scan(user)
      await user.type(await screen.findByLabelText(/^Bill name/), 'Lidl')
      await user.click(saveButton())
      expect(savedBill().items.map((i) => i.name_suggested)).toEqual([true, true, false])
      await waitFor(() => expect(mockSaveRenames).toHaveBeenCalled())
      expect(remembered()).toEqual([])
    })

    it("follows the group and the shop chosen after the scan", async () => {
      const row = (shop, name) => ({ printed_key: 'det plattl', shop, name })
      mockRenameRows.mockImplementation(async (id) => (id === 'g1' ? [row('coop', 'Coop soap'), row('lidl', 'Lidl soap')] : []))
      mockParse.mockResolvedValueOnce({ items: NAMED })
      const user = userEvent.setup()
      await openGroup()
      await scan(user)
      expect(await screen.findByRole('button', { name: /^Coop soap/ })).toBeInTheDocument()
      expect(screen.getByText('1 name suggested')).toBeInTheDocument()
      await user.type(screen.getByLabelText(/^Bill name/), 'Lidl 3/4')
      expect(screen.getByRole('button', { name: /^Lidl soap/ })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /^Pomodori/ }))
      await press(user, 'Done')
      await drawerGone()
      await user.click(screen.getByRole('button', { name: /^Group/ }))
      await user.click(await screen.findByRole('button', { name: /Lisbon trip/ }))
      expect(await screen.findByRole('button', { name: /^Detersivo piatti/ })).toBeInTheDocument()
      // The one somebody kept stays decided.
      expect(screen.getByText('1 name suggested')).toBeInTheDocument()
    })

    it('asks an AI for clearer names after Free OCR, once, with the printed names only', async () => {
      const items = [{ name: 'Fr rossa', printed: 'FR ROSSA', unit_price: 1, quantity: 1 }, { name: 'Sconto', printed: 'SCONTO', unit_price: -1, quantity: 1 }]
      mockParse.mockResolvedValueOnce({ items })
      mockSuggest.mockRejectedValueOnce(new Error('No more credit')).mockResolvedValueOnce(['Frutti rossi'])
      const user = userEvent.setup()
      await openGroup()
      await scan(user)
      const button = await screen.findByRole('button', { name: 'Make names readable' })
      expect(screen.getByText('Sends only the item names to Google Gemini.')).toBeInTheDocument()
      await user.click(button)
      expect(await screen.findByText('No more credit')).toBeInTheDocument()
      await user.click(button)
      expect(await screen.findByText('1 name suggested')).toBeInTheDocument()
      expect(mockSuggest).toHaveBeenLastCalledWith(['FR ROSSA'])
      expect(screen.getByRole('button', { name: /^Frutti rossi/ })).toBeInTheDocument()
      await press(user, 'Check')
      await press(user, 'Use printed: FR ROSSA')
      expect(screen.queryByRole('button', { name: 'Make names readable' })).toBeNull()
    })
  })

  it('lets one item have its own split', async () => {
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    await user.type(await screen.findByLabelText(/^Bill name/), 'Shop')
    await user.click(screen.getByRole('button', { name: /^Soap/ }))
    const sheet = within(screen.getByRole('dialog', { name: 'Edit item' }))
    await user.click(sheet.getByRole('button', { name: /^Luca, / }))
    await user.click(sheet.getByRole('button', { name: 'Done' }))
    await drawerGone()
    // Said under its name, and only there.
    expect(screen.getByRole('button', { name: /^Soap/ })).toHaveTextContent('You')
    expect(screen.getByRole('button', { name: /^Milk/ })).not.toHaveTextContent('You')
    await user.click(saveButton())
    expect(savedBill().items.map((i) => i.buyerIds)).toEqual([['m1', 'm2'], ['m1']])
  })

  it("says when the items don't add up to the receipt's total, until they do", async () => {
    mockParse.mockResolvedValueOnce({ items: SCANNED, total: 5.53 })
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    expect(await screen.findByText(/items add up to/)).toHaveTextContent('The items add up to €4.53, but the receipt says €5.53.')
    await addItem(user, 'Bag', '1')
    expect(screen.queryByText(/items add up to/)).toBeNull()
  })

  it('says nothing when they add up, or when no total was found', async () => {
    mockParse.mockResolvedValueOnce({ items: SCANNED, total: 4.53 })
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    await screen.findByText('2 items found with Free OCR')
    expect(screen.queryByText(/items add up to/)).toBeNull()
  })

  it('keeps the photo and offers the services again when nothing is found', async () => {
    mockParse.mockResolvedValueOnce({ items: [] })
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    expect(await screen.findByText(/Free OCR couldn't find any items/)).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Try again with' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'View full photo' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Type it in instead' }))
    expect(screen.getByRole('button', { name: 'Add an item' })).toBeInTheDocument()
    await splitTotal(user, '7')
    expect(screen.getByRole('button', { name: 'Save bill · €7.00' })).toBeInTheDocument()
  })

  it('scanning again replaces the scanned items but not the ones typed in', async () => {
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    await screen.findByRole('button', { name: /^Milk/ })
    await addItem(user, 'Bag', '1')
    await user.click(screen.getByRole('button', { name: 'Scan again' }))
    mockParse.mockResolvedValueOnce({ items: [{ name: 'Eggs', unit_price: 3, quantity: 1 }] })
    await user.click(screen.getByRole('button', { name: /^Scan with/ }))
    await screen.findByText('1 item found with Free OCR')
    await user.type(screen.getByLabelText(/^Bill name/), 'Shop')
    await user.click(saveButton())
    expect(savedBill().items.map((i) => i.name)).toEqual(['Bag', 'Eggs'])
  })

  it("doesn't put the old group's categories on items when the group changes mid-scan", async () => {
    let answer
    mockParse.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    await waitFor(() => expect(answer).toBeTruthy())
    await user.click(screen.getByRole('button', { name: /^Group/ }))
    await user.click(await screen.findByRole('button', { name: /^Lisbon trip/ }))
    await screen.findByText('Lisbon trip')
    await act(async () => answer({ items: SCANNED }))
    await user.type(screen.getByLabelText(/^Bill name/), 'Shop')
    await waitFor(() => expect(saveButton()).toBeEnabled())
    await user.click(saveButton())
    expect(savedBill().groupId).toBe('g2')
    expect(savedBill().items.map((i) => i.category_id)).toEqual([null, null])
  })

  it('shows what is found while it reads, then the items themselves', async () => {
    let answer, live
    mockParse.mockImplementationOnce((...args) => ((live = args[5]), new Promise((resolve) => (answer = resolve))))
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    await waitFor(() => expect(live).toBeTruthy())
    expect(screen.queryByRole('region', { name: 'Found so far' })).toBeNull()
    act(() => live.onItems(SCANNED.slice(0, 1)))
    const soFar = within(screen.getByRole('region', { name: 'Found so far' }))
    expect(soFar.getAllByRole('listitem')).toHaveLength(1)
    expect(soFar.getByText('Milk')).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
    expect(screen.getByText(/^1 item so far/)).toBeInTheDocument()
    act(() => live.onItems(SCANNED))
    expect(soFar.getAllByRole('listitem')).toHaveLength(2)
    await act(async () => answer({ items: SCANNED }))
    expect(screen.queryByRole('region', { name: 'Found so far' })).toBeNull()
    expect(screen.getByRole('button', { name: /^Milk/ })).toBeInTheDocument()
  })

  it('tells the service to stop, and drops what it had found', async () => {
    let live
    mockParse.mockImplementationOnce((...args) => ((live = args[5]), new Promise(() => {})))
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    await waitFor(() => expect(live).toBeTruthy())
    act(() => live.onItems(SCANNED))
    expect(live.signal.aborted).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    expect(live.signal.aborted).toBe(true)
    expect(screen.queryByText('Milk')).toBeNull()
  })

  it('ignores the answer after Stop', async () => {
    let answer
    mockParse.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const user = userEvent.setup()
    await openGroup()
    await scan(user)
    await waitFor(() => expect(answer).toBeTruthy())
    expect(saveButton()).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    await act(async () => answer({ items: SCANNED }))
    expect(screen.getByRole('radiogroup', { name: 'Read it with' })).toBeInTheDocument()
    expect(screen.queryByText('Milk')).toBeNull()
  })

  it('remembers the service without touching the one in Scan settings', async () => {
    setReceiptSettings({ strategyId: 'spatial' })
    const user = userEvent.setup()
    await openGroup()
    await addPhotos(user, photo())
    await user.click(screen.getByRole('radio', { name: /Local Ollama/ }))
    await user.click(screen.getByRole('button', { name: 'Scan with Local Ollama' }))
    await screen.findByText('2 items found with Local Ollama')
    expect(getReceiptSettings()).toMatchObject({ strategyId: 'spatial', lastScanStrategyId: 'ollama' })
  })

  it('offers no service for a text file until one that can read it is set up', async () => {
    const user = userEvent.setup()
    await openGroup()
    await addPhotos(user, photo('receipt.txt', 'text/plain'), 'file')
    expect(screen.getByText('receipt.txt')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Free OCR/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'No service can read this file' })).toBeDisabled()
  })

  it('keeps everything while you set up a service', async () => {
    const user = userEvent.setup()
    await openGroup()
    await user.type(screen.getByLabelText(/^Bill name/), 'Shop')
    await addPhotos(user, photo())
    await user.click(screen.getByRole('button', { name: 'Set up Google Gemini' }))
    expect(screen.getByText('At /scan-settings')).toBeInTheDocument()
    setReceiptSettings({ geminiApiKey: 'test-key' })
    await user.click(screen.getByRole('button', { name: 'Go back' }))
    await user.click(await screen.findByRole('button', { name: 'Scan with Google Gemini' }))
    await screen.findByText('2 items found with Google Gemini')
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('Shop')
  })
})

describe('New bill: leaving', () => {
  it('closes at once when nothing was filled in, and asks first when something was', async () => {
    const user = userEvent.setup()
    await openGroup()
    await user.type(screen.getByLabelText(/^Bill name/), 'Pizza')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    const sheet = await screen.findByRole('dialog', { name: 'Discard this bill?' })
    await user.click(within(sheet).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('Pizza')
    await user.clear(screen.getByLabelText(/^Bill name/))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('At /groups/g1')).toBeInTheDocument()
    expect(mockSave).not.toHaveBeenCalled()
  })

  function BackButton() {
    const navigate = useNavigate()
    return (
      <button type="button" onClick={() => navigate(-1)}>
        Phone back
      </button>
    )
  }
  const openWithBack = async () => {
    renderAt(['/groups/g1', '/groups/g1/bills/new'], <BackButton />)
    await ready()
  }

  it("keeps what was typed after the phone's Back, until Start over", async () => {
    const user = userEvent.setup()
    await openWithBack()
    await user.type(screen.getByLabelText(/^Bill name/), 'Pizza')
    await user.click(screen.getByRole('button', { name: 'Phone back' }))
    await user.click(await screen.findByRole('button', { name: 'New bill' }))
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('Pizza')
    await user.click(screen.getByRole('button', { name: 'Start over' }))
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('')
    await user.click(screen.getByRole('button', { name: 'Phone back' }))
    await user.click(await screen.findByRole('button', { name: 'New bill' }))
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('')
    expect(screen.queryByRole('button', { name: 'Start over' })).toBeNull()
  })

  it("can't be cancelled while saving, and a save finishing after Back doesn't pull you to the bill", async () => {
    let answer
    mockSave.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const user = userEvent.setup()
    await openWithBack()
    await fillIn(user, 'Pizza')
    await user.click(saveButton())
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Phone back' }))
    await act(async () => answer({ error: null }))
    expect(screen.getByText('At /groups/g1')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'New bill' }))
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('')
  })

  it("stays where you went when you go back while the ink is spreading", async () => {
    const spill = vi.fn()
    const user = userEvent.setup()
    render(
      <CurrencyProvider>
        <InkContext.Provider value={{ covering: false, spill }}>
          <MemoryRouter initialEntries={['/', '/groups/g2', '/groups/g1/bills/new']}>
            <BackButton />
            <Routes>
              <Route path="/groups/:groupId/bills/new" element={<NewBill />} />
              <Route path="*" element={<Elsewhere />} />
            </Routes>
          </MemoryRouter>
        </InkContext.Provider>
      </CurrencyProvider>
    )
    await ready()
    await fillIn(user, 'Pizza')
    await user.click(saveButton())
    expect(spill).toHaveBeenCalledOnce()
    await user.click(screen.getByRole('button', { name: 'Phone back' }))
    act(() => spill.mock.calls[0][0].onCovered())
    expect(screen.getByText('At /groups/g2')).toBeInTheDocument()
  })

  it('says in the ink that a bill was saved offline', async () => {
    online.value = false
    groupViewCache.set('g1', { group: GROUPS.g1, allMembers: MEMBERS.g1, categories: CATEGORIES.g1 })
    const spill = vi.fn()
    const user = userEvent.setup()
    render(
      <CurrencyProvider>
        <InkContext.Provider value={{ covering: false, spill }}>
          <MemoryRouter initialEntries={['/groups/g1/bills/new']}>
            <Routes>
              <Route path="/groups/:groupId/bills/new" element={<NewBill />} />
            </Routes>
          </MemoryRouter>
        </InkContext.Provider>
      </CurrencyProvider>
    )
    await ready()
    await fillIn(user, 'Train', '18.50')
    await user.click(saveButton())
    await waitFor(() => expect(spill).toHaveBeenCalledWith(expect.objectContaining({ title: 'Train', caption: 'Saved offline' })))
  })

  it('steps back to the list it was opened from, leaving no second copy of it', async () => {
    window.history.replaceState({ idx: 4 }, '')
    rememberListVisit('g1')
    window.history.replaceState({ idx: 5 }, '')
    try {
      const user = userEvent.setup()
      renderAt(['/', '/groups/g1', '/groups/g1/bills/new'])
      await ready()
      await fillIn(user, 'Pizza')
      await user.click(saveButton())
      expect(await screen.findByText('At /groups/g1')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Go back' }))
      expect(screen.getByText('At /')).toBeInTheDocument()
    } finally {
      window.history.replaceState(null, '')
    }
  })

  it('after a failed save, Discard also takes back whatever got saved', async () => {
    mockSave.mockResolvedValueOnce({ error: "Couldn't save this bill: busy" })
    const user = userEvent.setup()
    await openGroup()
    await fillIn(user, 'Pizza')
    await user.click(saveButton())
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    const sheet = await screen.findByRole('dialog', { name: 'Discard this bill?' })
    await user.click(within(sheet).getByRole('button', { name: 'Discard' }))
    expect(await screen.findByText('At /groups/g1')).toBeInTheDocument()
    expect(mockRemove.mock.calls[0][1]).toBe(savedBill().id)
  })

  it("won't queue a second copy when the connection drops after a failed save", async () => {
    mockSave.mockImplementationOnce(async () => {
      online.value = false
      return { error: "Couldn't save this bill: offline" }
    })
    const user = userEvent.setup()
    await openGroup()
    await fillIn(user, 'Pizza')
    await user.click(saveButton())
    expect(await screen.findByText("You're offline. Reconnect to finish saving this bill.")).toBeInTheDocument()
    expect(tile('Category')).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
    expect(mockEnqueue).not.toHaveBeenCalled()
  })
})

describe('New bill: offline', () => {
  beforeEach(() => {
    online.value = false
    groupViewCache.set('g1', { group: GROUPS.g1, allMembers: MEMBERS.g1, categories: CATEGORIES.g1 })
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, [GROUPS.g1, GROUPS.g2])
  })

  it('saves a draft with every detail and returns to the group', async () => {
    const user = userEvent.setup()
    await openGroup()
    await fillIn(user, 'Train', '18.50')
    await chooseCategory(user, 'Groceries')
    await user.click(saveButton())
    expect(await screen.findByText('Saved offline — will sync when you reconnect.')).toBeInTheDocument()
    expect(screen.getByText('At /groups/g1')).toBeInTheDocument()
    expect(mockEnqueue).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'me', groupId: 'g1', title: 'Train', amount: 18.5, paidBy: 'm1', categoryId: 'c1', buyerIds: ['m1', 'm2'] })
    )
    expect(mockSave).not.toHaveBeenCalled()
  })

  it('reuses the last category in a draft too', async () => {
    const bills = [{ id: 'b1', title: 'Train', category_id: 'c1', created_at: '2026-12-01', items: [] }]
    groupViewCache.set('g1', { group: GROUPS.g1, allMembers: MEMBERS.g1, categories: CATEGORIES.g1, bills })
    const user = userEvent.setup()
    await openGroup()
    await fillIn(user, 'Train')
    await user.click(saveButton())
    await screen.findByText('At /groups/g1')
    expect(mockEnqueue).toHaveBeenCalledWith(expect.objectContaining({ categoryId: 'c1' }))
    expect(mockBills).not.toHaveBeenCalled()
  })

  it('says why separate items have to wait', async () => {
    const user = userEvent.setup()
    await openGroup()
    await user.type(screen.getByLabelText(/^Bill name/), 'Shop')
    await listItems(user)
    // Nor can one be read here.
    expect(screen.queryByRole('button', { name: 'Scan a receipt' })).toBeNull()
    await addItem(user, 'Bread', '5')
    expect(saveButton()).toBeDisabled()
    expect(screen.getByText(/A bill with separate items can be saved once you're back/)).toBeInTheDocument()
  })

  it('says why a bill several people paid has to wait', async () => {
    const user = userEvent.setup()
    await openGroup()
    await fillIn(user, 'Dinner', '50')
    await user.click(tile('Paid by'))
    await user.click(screen.getByRole('button', { name: 'More than one person paid' }))
    await user.click(screen.getByRole('button', { name: 'Luca' }))
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await drawerGone()
    expect(screen.getByText("You're offline. A bill several people paid can be saved once you're back.")).toBeInTheDocument()
    await choosePayerAgain(user)
    await user.click(saveButton())
    await waitFor(() => expect(mockEnqueue).toHaveBeenCalledOnce())
  })
  const choosePayerAgain = async (user) => {
    await user.click(tile('Paid by'))
    await user.click(screen.getByRole('button', { name: 'Only one person paid' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'You' }))
    await drawerGone()
  }

  it('only offers groups saved on this device', async () => {
    const user = userEvent.setup()
    renderAt('/bills/new')
    await user.click(screen.getByRole('button', { name: 'Choose a group' }))
    expect(screen.getByRole('button', { name: /^Flat 3B/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /^Lisbon trip/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /^Personal/ })).toBeDisabled()
  })
})

describe('the floating buttons', () => {
  it('open the page with the group filled in', async () => {
    const user = userEvent.setup()
    renderAt('/groups/g1')
    await user.click(screen.getByRole('button', { name: 'New bill' }))
    expect(await screen.findByRole('button', { name: 'Group, Flat 3B' })).toBeInTheDocument()
  })

  it('carry a photo over from the camera', async () => {
    const user = userEvent.setup()
    renderAt('/groups/g1')
    const input = screen.getByLabelText('Receipt photo')
    expect(input).toHaveAttribute('capture', 'environment')
    await user.upload(input, photo())
    expect(await screen.findByRole('radiogroup', { name: 'Read it with' })).toBeInTheDocument()
  })

  it('open the page without a photo when the camera is cancelled', async () => {
    renderAt('/groups/g1')
    fireEvent(screen.getByLabelText('Receipt photo'), new Event('cancel', { bubbles: true }))
    // Among the items already: a photo from the gallery is a tap away.
    fireEvent.click(await screen.findByRole('button', { name: 'Scan a receipt' }))
    expect(screen.getByRole('button', { name: 'Gallery' })).toBeInTheDocument()
  })

  it('turn the camera off without a connection', () => {
    online.value = false
    renderAt('/groups/g1')
    expect(screen.getByRole('button', { name: 'Scan a receipt' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'New bill' })).toBeEnabled()
  })
})

describe('New bill on a computer', () => {
  const holding = (...files) => ({ dataTransfer: { types: ['Files'], files } })
  beforeEach(() => {
    window.matchMedia = (query) => ({
      matches: query.includes('pointer: fine'),
      addEventListener() {},
      removeEventListener() {},
    })
  })
  afterEach(() => {
    delete window.matchMedia
  })

  // The place for a receipt is beside the items.
  const openItems = async () => {
    await openGroup()
    await listItems(userEvent.setup())
  }

  it('goes straight to the name', async () => {
    await openGroup()
    expect(screen.getByLabelText(/^Bill name/)).toHaveFocus()
  })

  it('takes a dropped receipt, in place of the camera, gallery and file buttons', async () => {
    await openItems()
    expect(screen.queryByRole('button', { name: 'Camera' })).toBeNull()
    const area = screen.getByText(/Drop it here/).parentElement
    fireEvent.dragOver(area, holding())
    expect(screen.getByText('Drop it to add the receipt')).toBeInTheDocument()
    fireEvent.drop(area, holding(photo()))
    expect(await screen.findByText('Read it with')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Choose another file' })).toBeInTheDocument()
  })

  it('says so when the file is not a receipt it can read, then takes a chosen one', async () => {
    const user = userEvent.setup()
    await openItems()
    fireEvent.drop(screen.getByText(/Drop it here/).parentElement, holding(photo('plan.docx', 'application/msword')))
    expect(screen.getByRole('alert')).toHaveTextContent('“plan.docx”')
    await user.upload(screen.getByLabelText('Receipt file'), photo('receipt.pdf', 'application/pdf'))
    expect(await screen.findByText('Read it with')).toBeInTheDocument()
  })

  it('uploads from the corner button, and closing the file picker changes nothing', async () => {
    const user = userEvent.setup()
    renderAt('/groups/g1')
    expect(screen.getByRole('button', { name: 'Upload a receipt' })).toBeInTheDocument()
    const input = screen.getByLabelText('Receipt file')
    expect(input).not.toHaveAttribute('capture')
    fireEvent(input, new Event('cancel'))
    expect(screen.getByText('At /groups/g1')).toBeInTheDocument()
    await user.upload(input, photo('receipt.pdf', 'application/pdf'))
    expect(await screen.findByText('Read it with')).toBeInTheDocument()
  })

  it('refuses a wrong file from either button, and changes nothing', async () => {
    const user = userEvent.setup({ applyAccept: false })
    const wrong = photo('plan.docx', 'application/msword')
    const corner = renderAt('/groups/g1')
    await user.upload(screen.getByLabelText('Receipt file'), wrong)
    expect(screen.getByRole('alert')).toHaveTextContent('“plan.docx”')
    expect(screen.getByText('At /groups/g1')).toBeInTheDocument()
    corner.unmount()

    await openItems()
    await user.upload(screen.getByLabelText('Receipt file'), photo('good.jpg'))
    await user.upload(await screen.findByLabelText('Receipt file'), wrong)
    expect(screen.getByRole('alert')).toHaveTextContent('“plan.docx”')
    expect(screen.getByText('Read it with')).toBeInTheDocument()
  })

  it('adds a receipt to the bill left unfinished instead of wiping it', async () => {
    const user = userEvent.setup()
    const page = renderAt(['/groups/g1', '/groups/g1/bills/new'])
    await user.type(await screen.findByLabelText(/^Bill name/), 'Pizza night')
    page.unmount()

    renderAt('/groups/g1')
    await user.upload(screen.getByLabelText('Receipt file'), photo())
    expect(await screen.findByText('Read it with')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Type it in instead' }))
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('Pizza night')
    expect(screen.getByRole('button', { name: 'Start over' })).toBeInTheDocument()
  })

  it('replaces a receipt by dropping another on it, and keeps it when the drop is wrong', async () => {
    await openItems()
    fireEvent.drop(screen.getByText(/Drop it here/).parentElement, holding(photo('good.txt', 'text/plain')))
    const receipt = await screen.findByText('good.txt')
    for (const [files, message] of [
      [[photo('bad.svg', 'image/svg+xml')], '“bad.svg”'],
      [[photo('Receipts', '')], '“Receipts”'],
    ]) {
      fireEvent.drop(receipt, holding(...files))
      expect(screen.getByRole('alert')).toHaveTextContent(message)
      expect(screen.getByText('good.txt')).toBeInTheDocument()
    }
    fireEvent.dragOver(receipt, holding())
    expect(screen.getByText('Drop it to replace the receipt')).toBeInTheDocument()
    fireEvent.drop(receipt, holding(photo('better.txt', 'text/plain')))
    expect(await screen.findByText('better.txt')).toBeInTheDocument()
    expect(screen.queryByText('good.txt')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('adds several dropped at once, naming what it cannot read, ten at most', async () => {
    await openItems()
    fireEvent.drop(screen.getByText(/Drop it here/).parentElement, holding(photo('one.pdf', 'application/pdf')))
    fireEvent.drop(await screen.findByText('one.pdf'), holding(photo('two.jpg'), photo('three.jpg')))
    expect(await screen.findByRole('button', { name: 'Scan 3 receipts' })).toBeInTheDocument()
    const strip = () => screen.getByRole('button', { name: 'Remove receipt 1' })
    fireEvent.drop(strip(), holding(photo('bad.svg', 'image/svg+xml'), photo('four.jpg')))
    expect(await screen.findByRole('button', { name: 'Scan 4 receipts' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('“bad.svg”')
    fireEvent.drop(strip(), holding(...Array.from({ length: 8 }, (_, i) => photo(`${i}.jpg`))))
    expect(await screen.findByRole('button', { name: 'Scan 10 receipts' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('so 2 were left out')
  })

  it('takes several from the corner button, naming what it cannot read', async () => {
    const user = userEvent.setup({ applyAccept: false })
    renderAt('/groups/g1')
    await user.upload(screen.getByLabelText('Receipt file'), [photo('a.jpg'), photo('bad.svg', 'image/svg+xml'), photo('b.jpg')])
    expect(await screen.findByRole('button', { name: 'Scan 2 receipts' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('“bad.svg”')
  })

  it('names what it cannot read and counts what is too many, when both happen on the way in', async () => {
    const user = userEvent.setup({ applyAccept: false })
    const page = renderAt(['/groups/g1', '/groups/g1/bills/new'])
    await ready()
    await listItems(user)
    await user.upload(screen.getByLabelText('Receipt file'), [photo('a.jpg'), photo('b.jpg')])
    page.unmount()
    const many = [photo('bad.svg', 'image/svg+xml'), ...Array.from({ length: 11 }, (_, i) => photo(`${i}.jpg`))]
    const joined = renderAt('/groups/g1')
    await user.upload(screen.getByLabelText('Receipt file'), many)
    expect(await screen.findByRole('button', { name: 'Scan 10 receipts' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(/“bad\.svg”.* so 3 were left out\.$/)

    mockParse.mockReturnValue(new Promise(() => {}))
    await press(user, 'Scan 10 receipts')
    await press(user, 'Skip')
    await press(user, 'Stop')
    joined.unmount()
    renderAt('/groups/g1')
    await user.upload(screen.getByLabelText('Receipt file'), many)
    await waitFor(() => expect(getQueue().receipts).toHaveLength(11))
    expect(screen.getByRole('alert')).toHaveTextContent(/“bad\.svg”.* so 10 were left out\.$/)
  })

  it('with a bill for each, a dropped file replaces the photo on screen and adds none', async () => {
    readByName()
    const user = userEvent.setup()
    await openItems()
    await user.upload(screen.getByLabelText('Receipt file'), [photo('milk.jpg'), photo('bread.jpg')])
    await press(user, 'Scan 2 receipts')
    await screen.findByRole('button', { name: /^Milk/ })
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull()
    const soap = photo('soap.jpg')
    fireEvent.drop(screen.getByRole('button', { name: 'View full photo' }), holding(soap))
    await waitFor(() => expect(getQueue().receipts[0].file).toBe(soap))
    expect(getQueue().receipts).toHaveLength(2)

    fireEvent.drop(screen.getByRole('button', { name: 'View full photo' }), holding(photo('a.jpg'), photo('b.jpg'), photo('bad.svg', 'image/svg+xml')))
    expect(await screen.findByRole('alert')).toHaveTextContent(/“bad\.svg”.*Choose one receipt to replace this one\./)
    expect(getQueue().receipts[0].file).toBe(soap)
  })

  it('takes no replacement while the receipt is being read', async () => {
    const user = userEvent.setup()
    mockParse.mockReturnValue(new Promise(() => {}))
    await openItems()
    await user.upload(screen.getByLabelText('Receipt file'), photo())
    await user.click(screen.getByRole('button', { name: /^Scan with/ }))
    const receipt = screen.getByRole('button', { name: 'View full photo' })
    fireEvent.dragOver(receipt, holding())
    expect(screen.queryByText('Drop it to replace the receipt')).toBeNull()
    fireEvent.drop(receipt, holding(photo('other.txt', 'text/plain')))
    expect(screen.queryByText('other.txt')).toBeNull()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
  })

  it('takes no drop on a touch device, where the camera still joins an unfinished bill', async () => {
    delete window.matchMedia
    const user = userEvent.setup()
    const page = renderAt(['/groups/g1', '/groups/g1/bills/new'])
    await ready()
    await listItems(user)
    fireEvent.drop(screen.getByText('No items yet'), holding(photo()))
    expect(screen.queryByText('Read it with')).toBeNull()
    await user.type(screen.getByLabelText(/^Bill name/), 'Coffee')
    page.unmount()

    renderAt('/groups/g1')
    await user.upload(screen.getByLabelText('Receipt photo'), photo())
    expect(await screen.findByText('Read it with')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start over' })).toBeInTheDocument()
  })
})

// Each photo reads as one item named after its file: milk.jpg → Milk.
const PRICES = { milk: 2, bread: 3, soap: 4 }
function readByName() {
  mockParse.mockImplementation((name) => {
    const key = name.split('.')[0]
    if (!PRICES[key]) return Promise.reject(new Error(`Too blurry: ${key}`))
    return Promise.resolve({ items: [{ name: key[0].toUpperCase() + key.slice(1), unit_price: PRICES[key], quantity: 1 }] })
  })
}
const addSeveral = async (user, ...names) => {
  await addPhotos(user, names.map((name) => photo(`${name}.jpg`)))
}
const press = (user, name) => user.click(screen.getByRole('button', { name }))

describe('New bill: several receipts on one bill', () => {
  beforeEach(readByName)
  const oneBill = async (user, ...names) => {
    await openGroup()
    await addSeveral(user, ...names)
    await user.click(screen.getByRole('radio', { name: /^One bill/ }))
    await press(user, `Scan ${names.length} receipts`)
  }

  it('reads them one after another into one list, under each photo', async () => {
    const user = userEvent.setup()
    await oneBill(user, 'milk', 'bread')
    await screen.findByText('2 items found with Free OCR')
    const headings = screen.getAllByRole('button', { name: /^View photo/ })
    expect(headings.map((h) => h.getAttribute('aria-label'))).toEqual(['View photo 1', 'View photo 2'])
    expect(headings[1].compareDocumentPosition(screen.getByRole('button', { name: /^Milk/ })) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    await user.type(screen.getByLabelText(/^Bill name/), 'Shop')
    await press(user, 'Save bill · €5.00')
    expect(mockSave).toHaveBeenCalledTimes(1)
    expect(savedBill().items.map((i) => i.name)).toEqual(['Milk', 'Bread'])
  })

  it('keeps the others when one fails, and tries only that one again', async () => {
    const user = userEvent.setup()
    await oneBill(user, 'milk', 'blur', 'bread')
    expect(await screen.findByText(/Photo 2 couldn't be read/)).toHaveTextContent('Too blurry')
    await addItem(user, 'Bag', '1')
    mockParse.mockClear()
    mockParse.mockResolvedValueOnce({ items: SCANNED })
    await press(user, 'Try again, photo 2')
    await screen.findByText('4 items found with Free OCR')
    expect(mockParse).toHaveBeenCalledTimes(1)
    await user.type(screen.getByLabelText(/^Bill name/), 'Shop')
    await user.click(saveButton())
    expect(savedBill().items.map((i) => i.name).sort()).toEqual(['Bag', 'Bread', 'Milk', 'Milk', 'Soap'])
  })

  it("says which photo's items don't add up", async () => {
    mockParse.mockResolvedValueOnce({ items: SCANNED, total: 4.53 }).mockResolvedValueOnce({ items: SCANNED, total: 6 })
    const user = userEvent.setup()
    await oneBill(user, 'milk', 'bread')
    expect(await screen.findByText(/items add up to/)).toHaveTextContent('Photo 2: the items add up to €4.53, but the receipt says €6.00.')
  })

  it('offers the services again when none can be read', async () => {
    const user = userEvent.setup()
    await oneBill(user, 'blur', 'dark')
    expect(await screen.findByText('Too blurry: blur')).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Try again with' })).toBeInTheDocument()
  })

  it('after Stop reads only what is left, without asking again', async () => {
    mockParse.mockResolvedValueOnce({ items: SCANNED }).mockReturnValueOnce(new Promise(() => {}))
    const user = userEvent.setup()
    await oneBill(user, 'milk', 'bread')
    expect(await screen.findByText('Reading receipt 2 of 2 with Free OCR…')).toBeInTheDocument()
    await press(user, 'Stop')
    expect(screen.queryByText('What are they?')).toBeNull()
    await press(user, 'Scan 1 receipt')
    await screen.findByText('3 items found with Free OCR')
  })

  it('adds one more after scanning, and reads only that', async () => {
    const user = userEvent.setup()
    await oneBill(user, 'milk', 'bread')
    await screen.findByText('2 items found with Free OCR')
    mockParse.mockClear()
    await press(user, 'Add')
    await user.upload(within(screen.getByRole('dialog')).getByLabelText('Receipt from gallery'), photo('soap.jpg'))
    expect(screen.queryByText('What are they?')).toBeNull()
    await press(user, 'Scan 1 receipt')
    await screen.findByText('3 items found with Free OCR')
    expect(mockParse).toHaveBeenCalledTimes(1)
  })

  it('takes several from Gallery and File, one from Camera', async () => {
    const user = userEvent.setup()
    await openGroup()
    await listItems(user)
    await press(user, 'Scan a receipt')
    expect(screen.getByLabelText('Receipt from camera')).not.toHaveAttribute('multiple')
    expect(screen.getByLabelText('Receipt from gallery')).toHaveAttribute('multiple')
    expect(screen.getByLabelText('Receipt from file')).toHaveAttribute('multiple')
  })

  it('offers only services that can read every file', async () => {
    const user = userEvent.setup()
    await openGroup()
    await addPhotos(user, [photo('milk.jpg'), photo('mail.txt', 'text/plain')], 'file')
    expect(await screen.findByRole('radio', { name: /Free OCR/ })).toBeDisabled()
  })

  it('opens a photo from its heading', async () => {
    const user = userEvent.setup()
    await oneBill(user, 'milk', 'bread')
    await user.click(await screen.findByRole('button', { name: 'View photo 2' }))
    expect(within(screen.getByRole('dialog')).getByRole('img')).toBeInTheDocument()
  })

  it('moves on to the next picture after removing one', async () => {
    const user = userEvent.setup()
    await openGroup()
    await addSeveral(user, 'milk', 'bread', 'soap')
    await press(user, 'Remove receipt 3')
    expect(screen.getByRole('button', { name: 'Remove receipt 2' })).toHaveFocus()
  })

  it('adds and removes receipts before scanning, ten at most', async () => {
    const user = userEvent.setup()
    await openGroup()
    await addSeveral(user, 'milk')
    expect(screen.queryByText('What are they?')).toBeNull()
    await press(user, 'Add another receipt')
    const sheet = screen.getByRole('dialog', { name: 'Add receipts' })
    await user.upload(within(sheet).getByLabelText('Receipt from gallery'), Array.from({ length: 11 }, (_, i) => photo(`${i}.jpg`)))
    expect(screen.getByRole('alert')).toHaveTextContent('up to 10 receipts at a time, so 2 were left out')
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull()
    await press(user, 'Remove receipt 1')
    expect(screen.getByRole('button', { name: 'Scan 9 receipts' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument()
  })
})

describe('New bill: a bill for each receipt', () => {
  beforeEach(readByName)
  const picture = (name) => screen.getByRole('button', { name })
  const start = async (user, names = ['milk', 'bread', 'soap']) => {
    renderAt(['/groups/g1', '/groups/g1/bills/new'])
    await ready()
    await addSeveral(user, ...names)
    await press(user, `Scan ${names.length} receipts`)
  }
  const nameIt = async (user, name) => user.type(await screen.findByLabelText(/^Bill name/), name)

  it('saves them one by one, carrying over the payer and split but not the name or note', SLOW, async () => {
    const user = userEvent.setup()
    await start(user)
    await screen.findByRole('button', { name: /^Milk/ })
    await choosePayer(user, 'Luca')
    await writeNote(user, 'Only here')
    await nameIt(user, 'Groceries')
    await press(user, 'Save and next · €2.00')
    expect(await screen.findByRole('button', { name: /^Bread/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Milk/ })).toBeNull()
    expect(picture('Receipt 1, Groceries, saved, €2.00')).toBeEnabled()
    expect(picture('Receipt 2, now')).toHaveAttribute('aria-current', 'step')
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('')
    expect(tile('Note')).toHaveTextContent('Add a note')
    expect(tile('Paid by')).toHaveTextContent('Luca')
    await press(user, 'Skip')
    await nameIt(user, 'Pharmacy')
    await press(user, 'Save and finish · €4.00')

    expect(await screen.findByRole('heading', { name: 'All done' })).toBeInTheDocument()
    expect(screen.getByText(/^2 bills saved/)).toBeInTheDocument()
    expect(mockSave.mock.calls.map(([, bill]) => [bill.title, bill.paidBy, bill.items.length])).toEqual([
      ['Groceries', 'm2', 1],
      ['Pharmacy', 'm2', 1],
    ])
    await press(user, 'Add it now, receipt 2')
    expect(await screen.findByRole('button', { name: /^Bread/ })).toBeInTheDocument()
    await nameIt(user, 'Bakery')
    await press(user, 'Save and finish · €3.00')
    await user.click(await screen.findByRole('button', { name: 'Done' }))
    await user.click(await screen.findByRole('button', { name: 'New bill' }))
    expect(screen.getByText('How do you want to split it?')).toBeInTheDocument()
  })

  // Development mode opens every page twice; the list has to survive that.
  it('still shows what was saved at the end in development mode', async () => {
    const user = userEvent.setup()
    renderAt(['/groups/g1', '/groups/g1/bills/new'], null, { wrapper: StrictMode })
    await ready()
    await addSeveral(user, 'milk', 'bread')
    await press(user, 'Scan 2 receipts')
    await press(user, 'Skip')
    await press(user, 'Skip')
    expect(await screen.findByRole('heading', { name: 'All done' })).toBeInTheDocument()
    await act(async () => {})
    expect(screen.getByText('No bills were saved.')).toBeInTheDocument()
  })

  it('keeps what is filled in on each while you go back and forth', async () => {
    const user = userEvent.setup()
    await start(user)
    await nameIt(user, 'First')
    await user.click(picture('Receipt 3'))
    expect(await screen.findByRole('button', { name: /^Soap/ })).toBeInTheDocument()
    await nameIt(user, 'Third')
    await user.click(picture('Receipt 1'))
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('First')
    expect(screen.getAllByRole('button', { name: /^Milk/ })).toHaveLength(1)
    await user.click(picture('Receipt 3'))
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('Third')
  })

  it('opens a saved bill at once', async () => {
    const user = userEvent.setup()
    await start(user)
    await nameIt(user, 'Groceries')
    await screen.findByRole('button', { name: /^Milk/ })
    await press(user, /^Save and next/)
    await screen.findByRole('button', { name: /^Bread/ })
    await user.click(picture(/^Receipt 1/))
    expect(screen.getByText(`At /groups/g1/bills/${savedBill().id}`)).toBeInTheDocument()
  })

  it('stays on a receipt whose save fails, and tries again with the same bill', async () => {
    mockSave.mockResolvedValueOnce({ error: "Couldn't save this bill: busy" })
    const user = userEvent.setup()
    await start(user)
    await screen.findByRole('button', { name: /^Milk/ })
    await nameIt(user, 'Groceries')
    await press(user, /^Save and next/)
    expect(await screen.findByText("Couldn't save this bill: busy")).toBeInTheDocument()
    expect(picture('Receipt 1, now')).toBeInTheDocument()
    // Even after a look at another one.
    await user.click(picture('Receipt 2'))
    await user.click(picture('Receipt 1'))
    await press(user, /^Save and next/)
    await screen.findByRole('button', { name: /^Bread/ })
    const [first, second] = mockSave.mock.calls
    expect(second[1].id).toBe(first[1].id)
    expect(second[2]).toEqual({ retry: true })
  })

  it('says which could not be read, and offers the services when you get to it', async () => {
    const user = userEvent.setup()
    await start(user, ['milk', 'blur'])
    await user.click(await screen.findByRole('button', { name: 'Receipt 2, not read' }))
    expect(screen.getByText('Too blurry: blur')).toBeInTheDocument()
    mockParse.mockResolvedValueOnce({ items: SCANNED })
    await press(user, 'Scan with Free OCR')
    expect(await screen.findByText('2 items found with Free OCR')).toBeInTheDocument()
  })

  it('Stop leaves that receipt to you while the others are still read', async () => {
    mockParse.mockReturnValueOnce(new Promise(() => {}))
    const user = userEvent.setup()
    await start(user, ['milk', 'bread'])
    await user.click(await screen.findByRole('button', { name: 'Stop' }))
    expect(screen.getByText('Read it with')).toBeInTheDocument()
    await waitFor(() => expect(getQueue().receipts[1].scan.state).toBe('done'))
    expect(getQueue().receipts[0].scan.state).not.toBe('reading')
  })

  it('asks before stopping, and keeps what is saved', async () => {
    const user = userEvent.setup()
    await start(user)
    await screen.findByRole('button', { name: /^Milk/ })
    await nameIt(user, 'Groceries')
    await press(user, /^Save and next/)
    await screen.findByRole('button', { name: /^Bread/ })
    await press(user, 'Cancel')
    const sheet = screen.getByRole('dialog', { name: 'Stop here?' })
    expect(sheet).toHaveTextContent("Your saved bill stays. The 2 receipts left won't be added.")
    await user.click(within(sheet).getByRole('button', { name: 'Keep going' }))
    expect(screen.getByRole('button', { name: /^Bread/ })).toBeInTheDocument()
    await press(user, 'Cancel')
    await press(user, 'Stop')
    await user.click(await screen.findByRole('button', { name: 'New bill' }))
    expect(screen.getByText('How do you want to split it?')).toBeInTheDocument()
    expect(mockRemove).not.toHaveBeenCalled()
  })

  it('is still there after leaving, and a new receipt joins the end', async () => {
    const user = userEvent.setup()
    const page = renderAt(['/groups/g1', '/groups/g1/bills/new'])
    await ready()
    await addSeveral(user, 'milk', 'bread')
    await press(user, 'Scan 2 receipts')
    await screen.findByRole('button', { name: /^Milk/ })
    await nameIt(user, 'Groceries')
    page.unmount()

    renderAt('/groups/g1')
    await user.upload(screen.getByLabelText('Receipt photo'), photo('soap.jpg'))
    expect(await screen.findByRole('button', { name: 'Receipt 3' })).toBeInTheDocument()
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('Groceries')
    expect(screen.getByText("You didn't finish these receipts last time.")).toBeInTheDocument()
    await press(user, 'Skip')
    expect(screen.queryByText("You didn't finish these receipts last time.")).toBeNull()
  })

  it('marks a receipt saved even when the save ends after leaving', async () => {
    let answer
    mockSave.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const user = userEvent.setup()
    const page = renderAt(['/groups/g1', '/groups/g1/bills/new'])
    await ready()
    await addSeveral(user, 'milk', 'bread')
    await press(user, 'Scan 2 receipts')
    await screen.findByRole('button', { name: /^Milk/ })
    await nameIt(user, 'Groceries')
    await press(user, /^Save and next/)
    page.unmount()
    await act(async () => answer({ error: null }))
    renderAt('/groups/g1/bills/new')
    expect(await screen.findByRole('button', { name: /^Receipt 1, Groceries, saved/ })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /^Bread/ })).toBeInTheDocument()
  })

  it("can't be saved twice by leaving and coming back during the save", async () => {
    let answer
    mockSave.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const user = userEvent.setup()
    const page = renderAt(['/groups/g1', '/groups/g1/bills/new'])
    await ready()
    await addSeveral(user, 'milk', 'bread')
    await press(user, 'Scan 2 receipts')
    await screen.findByRole('button', { name: /^Milk/ })
    await nameIt(user, 'Groceries')
    await press(user, /^Save and next/)
    page.unmount()

    renderAt('/groups/g1/bills/new')
    expect(await screen.findByRole('button', { name: 'Saving…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Skip' })).toBeDisabled()
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('Groceries')
    // Nothing typed now would be in the bill on its way.
    expect(screen.getByLabelText(/^Bill name/).closest('[inert]')).not.toBeNull()
    expect(tile('Note').closest('[inert]')).not.toBeNull()
    await act(async () => answer({ error: "Couldn't save this bill: busy" }))
    expect(screen.getByLabelText(/^Bill name/).closest('[inert]')).toBeNull()
    expect(screen.getByText("Couldn't save this bill: busy")).toBeInTheDocument()
    await press(user, /^Save and next/)
    await screen.findByRole('button', { name: /^Bread/ })
    const [first, second] = mockSave.mock.calls
    expect(second[1].id).toBe(first[1].id)
    expect(second[2]).toEqual({ retry: true })
  })

  it('asks before dropping receipts still waiting at another address', async () => {
    const user = userEvent.setup()
    const page = renderAt(['/groups/g1', '/groups/g1/bills/new'])
    await ready()
    await addSeveral(user, 'milk', 'bread')
    await press(user, 'Scan 2 receipts')
    page.unmount()
    const before = getQueue().id

    renderAt('/bills/new')
    await pickGroup(user, /^Lisbon trip/)
    await addSeveral(user, 'soap', 'milk')
    await press(user, 'Scan 2 receipts')
    const sheet = screen.getByRole('dialog', { name: 'Stop the earlier receipts?' })
    await user.click(within(sheet).getByRole('button', { name: 'Not now' }))
    expect(getQueue().id).toBe(before)
    await press(user, 'Scan 2 receipts')
    await press(user, 'Start these')
    expect(await screen.findByRole('button', { name: 'Receipt 1, now' })).toBeInTheDocument()
    expect(getQueue().id).not.toBe(before)
  })

  it("won't drop earlier receipts while one of them is being saved", async () => {
    let answer
    mockSave.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const user = userEvent.setup()
    const page = renderAt(['/groups/g1', '/groups/g1/bills/new'])
    await ready()
    await addSeveral(user, 'milk', 'bread')
    await press(user, 'Scan 2 receipts')
    await screen.findByRole('button', { name: /^Milk/ })
    await nameIt(user, 'Groceries')
    await press(user, /^Save and next/)
    page.unmount()
    const before = getQueue().id

    renderAt('/bills/new')
    await pickGroup(user, /^Lisbon trip/)
    await addSeveral(user, 'soap', 'milk')
    await press(user, 'Scan 2 receipts')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText(/still being saved/)).toBeInTheDocument()
    expect(getQueue().id).toBe(before)
    await act(async () => answer({ error: null }))
    await press(user, 'Scan 2 receipts')
    expect(screen.getByRole('dialog', { name: 'Stop the earlier receipts?' })).toHaveTextContent('You still have 1 receipt left')
    expect(screen.queryByText(/still being saved/)).toBeNull()
  })

  it('has the service just set up selected when you come back to a receipt', async () => {
    const user = userEvent.setup()
    await start(user, ['blur', 'milk'])
    await user.click(await screen.findByRole('button', { name: 'Set up Google Gemini' }))
    setReceiptSettings({ geminiApiKey: 'test-key' })
    await user.click(screen.getByRole('button', { name: 'Go back' }))
    expect(await screen.findByRole('button', { name: 'Scan with Google Gemini' })).toBeInTheDocument()
  })

  it('carries the group chosen on one receipt over to the next', async () => {
    const user = userEvent.setup()
    await start(user, ['milk', 'bread'])
    await screen.findByRole('button', { name: /^Milk/ })
    await user.click(screen.getByRole('button', { name: /^Group/ }))
    await user.click(await screen.findByRole('button', { name: /Lisbon trip/ }))
    await press(user, 'Skip')
    expect(await screen.findByRole('button', { name: /^Group/ })).toHaveTextContent('Lisbon trip')
  })

  it('offline, saves a typed amount for a receipt still waiting to be read', async () => {
    mockParse.mockResolvedValueOnce({ items: SCANNED }).mockReturnValue(new Promise(() => {}))
    const user = userEvent.setup()
    await start(user, ['milk', 'bread'])
    await screen.findByRole('button', { name: /^Milk/ })
    online.value = false
    await press(user, 'Skip')
    await nameIt(user, 'Bakery')
    await splitTotal(user, '3')
    await press(user, 'Save and finish · €3.00')
    expect(await screen.findByText('Saved offline, will sync later')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Bakery/ })).toBeNull()
    expect(mockEnqueue).toHaveBeenCalledWith(expect.objectContaining({ title: 'Bakery', amount: 3 }))
  })

  it("won't skip offline after a failed save, which may be partly there", async () => {
    mockSave.mockImplementationOnce(async () => {
      online.value = false
      return { error: "Couldn't save this bill: offline" }
    })
    const user = userEvent.setup()
    await start(user)
    await screen.findByRole('button', { name: /^Milk/ })
    await nameIt(user, 'Groceries')
    await press(user, /^Save and next/)
    await screen.findByText("Couldn't save this bill: offline")
    await press(user, 'Skip')
    expect(screen.getByText(/Reconnect to skip it/)).toBeInTheDocument()
    expect(picture('Receipt 1, now')).toBeInTheDocument()
    await press(user, 'Cancel')
    expect(screen.getByRole('dialog', { name: 'Stop here?' })).toHaveTextContent('may already be saved')
  })

  it('keeps to ten when more join from the corner button', async () => {
    const user = userEvent.setup()
    const page = renderAt(['/groups/g1', '/groups/g1/bills/new'])
    await ready()
    await addSeveral(user, ...Array(10).fill('milk'))
    await press(user, 'Scan 10 receipts')
    page.unmount()
    renderAt('/groups/g1')
    await user.upload(screen.getByLabelText('Receipt photo'), photo('soap.jpg'))
    expect(await screen.findByText(/up to 10 receipts at a time, so 1 was left out/)).toBeInTheDocument()
    expect(getQueue().receipts).toHaveLength(10)
  })

  it('takes what was typed before scanning to the first receipt', async () => {
    const user = userEvent.setup()
    await openGroup()
    await user.type(screen.getByLabelText(/^Bill name/), 'Groceries')
    await addSeveral(user, 'milk', 'bread')
    await press(user, 'Scan 2 receipts')
    await screen.findByRole('button', { name: /^Milk/ })
    expect(screen.getByLabelText(/^Bill name/)).toHaveValue('Groceries')
  })
})
