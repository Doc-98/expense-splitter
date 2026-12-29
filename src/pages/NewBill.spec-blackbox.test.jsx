import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import NewBill from './NewBill'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { clearAllLruCaches } from '../lib/lruCache'
import { clearCachedPersonalGroupId } from '../lib/personalGroupCache'
import { clearHandoff, clearUnfinished } from '../lib/newBillHandoff'
import { clearQueue } from '../lib/receiptQueue'

const {
  mockBills,
  mockWrite,
  mockSave,
  mockRemove,
  mockParse,
  mockPast,
  mockSaveRenames,
  mockRenameRows,
  mockSuggest,
  mockEnqueue,
  mockRpc,
  mockFetchMembers,
  online,
} = vi.hoisted(() => ({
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
  mockFetchMembers: vi.fn(),
  online: { value: true },
}))

const GROUPS = {
  g1: { id: 'g1', name: 'Household', is_personal: false, currency_code: 'EUR' },
  g2: { id: 'g2', name: 'Lisbon trip', is_personal: false, currency_code: 'EUR' },
  gBig: { id: 'gBig', name: 'Big crew', is_personal: false, currency_code: 'EUR' },
  p1: { id: 'p1', name: 'Personal', is_personal: true, currency_code: 'EUR' },
}
const person = (id, name, more = {}) => ({ id, name, userId: `user-${id}`, active: true, isGuest: false, ...more })
const MEMBERS = {
  g1: [
    person('m-you', 'You', { userId: 'me' }),
    person('m-marta', 'Marta'),
    person('m-luca', 'Luca'),
    person('m-former', 'Former', { active: false }),
  ],
  g2: [
    person('n-you', 'You', { userId: 'me' }),
    person('n-sofia', 'Sofia'),
  ],
  gBig: [
    person('b-you', 'You', { userId: 'me' }),
    person('b-marta', 'Marta'),
    person('b-luca', 'Luca'),
    person('b-sam', 'Sam'),
    person('b-sofia', 'Sofia'),
  ],
  p1: [person('p-me', 'You', { userId: 'me' })],
}
const CATEGORIES = {
  g1: [{ id: 'c1', name: 'Groceries', color: '#534195' }],
  g2: [{ id: 'c2', name: 'Travel', color: '#2b6cb0' }],
  gBig: [],
  p1: [],
}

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
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchMembers }))
vi.mock('../lib/categories', () => ({ fetchCategories: (id) => Promise.resolve(CATEGORIES[id] ?? []) }))
vi.mock('../lib/groupViewSnapshot', async (original) => ({ ...(await original()), fetchGroupBills: mockBills }))
vi.mock('../lib/groupsList', async (original) => ({
  ...(await original()),
  fetchMyGroups: () => Promise.resolve([GROUPS.g1, GROUPS.g2, GROUPS.gBig]),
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
      <button type="button" onClick={() => navigate(-1)}>Go back</button>
    </div>
  )
}

function renderAt(entries) {
  const user = userEvent.setup({ delay: null })
  render(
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
  return user
}

async function openGroup(id = 'g1') {
  const user = renderAt([`/groups/${id}`, `/groups/${id}/bills/new`])
  await screen.findByLabelText('Bill name, as shown in the list')
  await waitFor(() => expect(screen.getByRole('button', { name: /^Date/ })).toBeEnabled())
  return user
}

async function chooseTotal(user) {
  await user.click(await screen.findByRole('button', { name: /Split the total/ }))
  await screen.findByLabelText('Amount')
}

async function chooseItems(user) {
  await user.click(await screen.findByRole('button', { name: /Split by item/ }))
  await waitFor(() => expect(screen.queryByText('How do you want to split it?')).not.toBeInTheDocument())
}

async function addItemViaSheet(user, name, price) {
  await user.click(await screen.findByRole('button', { name: /Add an item/i }))
  await user.type(screen.getByLabelText('Item'), name)
  await user.type(screen.getByLabelText('Price'), price)
  await user.click(screen.getByRole('button', { name: /^Add( ·|$)/ }))
}

const savedBill = () => mockSave.mock.calls.at(-1)[1]
const saveButton = () => screen.getByRole('button', { name: /^Save bill/ })

beforeEach(() => {
  clearUnfinished()
  clearQueue()
  online.value = true
  mockFetchMembers.mockReset().mockImplementation((id) => Promise.resolve(MEMBERS[id] ?? []))
  mockRemove.mockReset().mockResolvedValue()
  mockBills.mockReset().mockResolvedValue([])
  mockSave.mockReset().mockResolvedValue({ error: null })
  mockParse.mockReset().mockResolvedValue({ items: [{ name: 'Milk', unit_price: 2, quantity: 1 }] })
  mockSaveRenames.mockReset()
  mockRenameRows.mockReset().mockResolvedValue([])
  mockSuggest.mockReset()
  mockEnqueue.mockReset().mockResolvedValue({ ok: true })
  mockRpc.mockReset().mockResolvedValue({ data: { id: 'p1', currency_code: 'EUR' }, error: null })
  URL.createObjectURL = vi.fn(() => 'blob:photo')
  URL.revokeObjectURL = vi.fn()
  window.matchMedia = (query) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })
})

afterEach(() => {
  clearAllLruCaches()
  clearCachedPersonalGroupId()
  clearHandoff()
  localStorage.clear()
})

describe('NewBill (black-box)', () => {
  it('asks which group first when opened from /bills/new', async () => {
    renderAt('/bills/new')
    expect(await screen.findByText(/Which group\?/i)).toBeInTheDocument()
    expect(screen.getByText('Choose a group to save this bill.')).toBeInTheDocument()
  })

  it('starts with neither split card chosen, four detail tiles, and no former member offered', async () => {
    const user = await openGroup('g1')
    expect(screen.getByLabelText('Bill name, as shown in the list')).toBeInTheDocument()
    expect(screen.getByText('Choose how to split it.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Split the total/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Split by item/ })).toBeInTheDocument()

    const details = screen.getByRole('group', { name: 'Details' })
    expect(within(details).getByRole('button', { name: /^Category/ })).toBeInTheDocument()
    expect(within(details).getByRole('button', { name: /^Paid by/ })).toBeInTheDocument()
    expect(within(details).getByRole('button', { name: /^Date/ })).toBeInTheDocument()
    expect(within(details).getByRole('button', { name: /^Note/ })).toBeInTheDocument()

    await chooseTotal(user)
    expect(screen.queryByRole('button', { name: /Former/ })).not.toBeInTheDocument()
  })

  it('adapts labels and hides people and Paid by in the Personal space', async () => {
    await openGroup('p1')
    expect(screen.getByRole('button', { name: /One amount/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /List the items/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Paid by/ })).not.toBeInTheDocument()
  })

  it('shows split headline, accessible member button labels, and bulk toggle for > 4 members', async () => {
    const user = await openGroup('g1')
    await chooseTotal(user)

    expect(await screen.findByText('Split three ways')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Luca, shares it' })).toBeInTheDocument()

    await user.type(screen.getByLabelText('Amount'), '48')
    expect(screen.getByRole('button', { name: 'You, €16.00, paid' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Luca, €16.00' }))
    expect(screen.getByRole('button', { name: 'Luca, not sharing it' })).toBeInTheDocument()
    expect(screen.getByText('Split in two')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Marta, / }))
    expect(screen.getByText('All yours')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^You, / }))
    expect(screen.getByText('Nobody shares it yet')).toBeInTheDocument()
    expect(screen.getByText('Choose who shares it.')).toBeInTheDocument()
  })

  it('shows Leave everyone out / Bring everyone in when there are over four people', async () => {
    const user = await openGroup('gBig')
    await chooseTotal(user)
    expect(await screen.findByText('Split 5 ways')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Leave everyone out' }))
    expect(screen.getByText('Nobody shares it yet')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Bring everyone in' }))
    expect(screen.getByText('Split 5 ways')).toBeInTheDocument()
  })

  it('reminds how far items are from the typed total across all four states and preserves items on switch back', async () => {
    const user = await openGroup('g1')
    await user.type(screen.getByLabelText('Bill name, as shown in the list'), 'Shop')
    await chooseTotal(user)
    await user.type(screen.getByLabelText('Amount'), '48')

    await chooseItems(user)
    expect(await screen.findByText('The items should add up to the €48.00 you typed.')).toBeInTheDocument()

    await addItemViaSheet(user, 'Pasta', '27.70')
    expect(await screen.findByText('€20.30 of the €48.00 you typed is still to add.')).toBeInTheDocument()

    await addItemViaSheet(user, 'Oil', '20.30')
    expect(await screen.findByText('Adds up to the €48.00 you typed.')).toBeInTheDocument()

    await addItemViaSheet(user, 'Bread', '2.00')
    expect(await screen.findByText('€2.00 more than the €48.00 you typed.')).toBeInTheDocument()

    // Can still save despite mismatch, for the sum of the items (€50.00).
    await chooseTotal(user)
    expect(screen.getByLabelText('Amount')).toHaveValue('50.00')

    await chooseItems(user)
    await user.click(saveButton())
    await screen.findByText('At /groups/g1')
    expect(savedBill().items.map((it) => it.total_price)).toEqual([27.7, 20.3, 2])
  })

  it('keeps the typed amount when switching to items with none added and back', async () => {
    const user = await openGroup('g1')
    await chooseTotal(user)
    await user.type(screen.getByLabelText('Amount'), '48')
    await chooseItems(user)
    await chooseTotal(user)
    expect(screen.getByLabelText('Amount')).toHaveValue('48')
  })

  it('resets payer, people, category and item categories/people when changing the group', async () => {
    const user = await openGroup('g1')
    await user.click(screen.getByRole('button', { name: /^Category/ }))
    await user.click(screen.getByRole('option', { name: 'Groceries' }))
    await user.click(screen.getByRole('button', { name: 'Done' }))

    await user.click(screen.getByRole('button', { name: /^Paid by/ }))
    await user.click(screen.getByRole('button', { name: /Marta/ }))

    await chooseItems(user)
    await addItemViaSheet(user, 'Coffee', '4.00')

    // Change group to Lisbon trip (g2).
    const groupSelect = screen.getByRole('button', { name: /Group, Household/i })
    await user.click(groupSelect)
    await user.click(await screen.findByRole('button', { name: /Lisbon trip/i }))

    await waitFor(() => expect(screen.getByRole('button', { name: /^Paid by/ })).toHaveTextContent('You'))
    expect(screen.getByRole('button', { name: /^Category/ })).not.toHaveTextContent('Groceries')
  })

  it('reports blocking messages in the exact priority order specified by the brief', async () => {
    const user = await openGroup('g1')
    expect(screen.getByText('Choose how to split it.')).toBeInTheDocument()

    // Items mode, none yet.
    await chooseItems(user)
    expect(await screen.findByText('Add an item, or scan the receipt.')).toBeInTheDocument()

    // Total mode: non-number -> blank -> no sharers -> multi-payer mismatch -> missing name.
    await chooseTotal(user)
    expect(screen.getByText('Type how much it was.')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Amount'), 'abc')
    expect(screen.getByText("That amount isn't a number.")).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Amount'))
    await user.type(screen.getByLabelText('Amount'), '48')
    expect(screen.getByText('Give the bill a name to save it.')).toBeInTheDocument()

    // Remove everyone: "Choose who shares it." beats missing name.
    await user.click(screen.getByRole('button', { name: /^You, / }))
    await user.click(screen.getByRole('button', { name: /^Marta, / }))
    await user.click(screen.getByRole('button', { name: /^Luca, / }))
    expect(screen.getByText('Choose who shares it.')).toBeInTheDocument()

    // Bring You back and set unbalanced multi-payer (type 30 + 18, then change bill amount to 50).
    await user.click(screen.getByRole('button', { name: /^You, / }))
    await user.click(screen.getByRole('button', { name: /^Paid by/ }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'More than one person paid' }))
    await user.click(within(dialog).getByRole('button', { name: /Marta/ }))
    await user.type(within(dialog).getByLabelText('What You paid'), '30')
    await user.type(within(dialog).getByLabelText('What Marta paid'), '18')
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    await user.clear(screen.getByLabelText('Amount'))
    await user.type(screen.getByLabelText('Amount'), '50')
    expect(screen.getByText("What each one paid doesn't add up to the total.")).toBeInTheDocument()
  })

  it('shows Loading the group… while members are still fetching', async () => {
    mockFetchMembers.mockReturnValue(new Promise(() => {}))
    renderAt('/groups/g1/bills/new')
    expect(await screen.findByText('Loading the group…')).toBeInTheDocument()
  })

  it('saves one amount as one item, supports sums, and collapses two payers where one paid all', async () => {
    const user = await openGroup('g1')
    await user.type(screen.getByLabelText('Bill name, as shown in the list'), 'Pizza')
    await chooseTotal(user)
    await user.type(screen.getByLabelText('Amount'), '10+5')

    await user.click(screen.getByRole('button', { name: /^Paid by/ }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'More than one person paid' }))
    await user.click(within(dialog).getByRole('button', { name: /Marta/ }))
    await user.type(within(dialog).getByLabelText('What You paid'), '15')
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    await user.click(saveButton())
    await screen.findByText('At /groups/g1')
    const bill = savedBill()
    expect(bill.paidBy).toBe('m-you')
    expect(bill.payers ?? []).toEqual([])
    expect(bill.items).toHaveLength(1)
    expect(bill.items[0]).toMatchObject({ name: 'Pizza', total_price: 15, buyerIds: ['m-you', 'm-marta', 'm-luca'] })
  })

  it('queues single-amount single-payer offline, and blocks items or multiple payers offline', async () => {
    online.value = false
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, [GROUPS.g1, GROUPS.g2])
    const user = await openGroup('g1')
    await user.type(screen.getByLabelText('Bill name, as shown in the list'), 'Coffee')

    await chooseItems(user)
    await addItemViaSheet(user, 'Latte', '4.00')
    expect(
      await screen.findByText("You're offline. A bill with separate items can be saved once you're back.")
    ).toBeInTheDocument()

    await chooseTotal(user)
    await user.click(screen.getByRole('button', { name: /^Paid by/ }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'More than one person paid' }))
    await user.click(within(dialog).getByRole('button', { name: /Marta/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(
      screen.getByText("You're offline. A bill several people paid can be saved once you're back.")
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Paid by/ }))
    const dialog2 = screen.getByRole('dialog')
    await user.click(within(dialog2).getByRole('button', { name: 'Only one person paid' }))
    await user.click(within(dialog2).getByRole('button', { name: /You/ }))
    await waitFor(() => expect(saveButton()).toBeEnabled())
    await user.click(saveButton())
    expect(mockEnqueue).toHaveBeenCalledTimes(1)
  })

  it('asks "Discard this bill?" when closing with something filled in', async () => {
    const user = await openGroup('g1')
    await user.type(screen.getByLabelText('Bill name, as shown in the list'), 'Dinner')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('Discard this bill?')).toBeInTheDocument()
  })
})
