import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecordPayment from './RecordPayment'
import { PAYMENT_LOOKS, setPaymentLook } from '../lib/paymentLooks'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { InkContext } from '../context/InkContext'
import { groupViewCache } from '../lib/groupViewCache'
import { clearAllLruCaches } from '../lib/lruCache'
import { OFFLINE_READ_ONLY_MESSAGE } from '../lib/onlineStatus'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { readOutboxEntries, setActiveOfflineUser } from '../lib/offlineDb'
import { clearOutboxMemoryState } from '../lib/offlineOutbox'

// Same vi.hoisted() reasoning as every other Supabase-coupled test in this
// suite — vi.mock() factories are hoisted above ordinary variable
// declarations.
const { mockFrom, mockRpc, mockFetchAllGroupMembers, mockNavigate } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
  mockNavigate: vi.fn(),
}))

// This page is the first one in the suite to need both established
// Supabase-mocking styles at once: a query chain it builds itself (groups,
// payments — see groupsTable()/paymentsTable() below, same
// mirror-the-actual-chain-shape approach as GroupGeneralSection.test.jsx)
// and a lib function for the rest (fetchAllGroupMembers, same boundary
// GroupMembersSection.test.jsx already mocks).
// Which bills are still being picked on is asked apart from the balances.
const { unfinished } = vi.hoisted(() => ({ unfinished: [] }))
vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom, rpc: (name, args) => (name === 'get_unfinished_bills' ? Promise.resolve({ data: unfinished, error: null }) : mockRpc(name, args)) } }))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
// BackButton renders a real react-router-dom <Link> (to={`/groups/${groupId}`})
// — no earlier component test in this suite has needed one, since none of
// them rendered a BackButton. A plain <a> stands in for it; nothing here
// asserts on real Router navigation, just where the link points.
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => mockNavigate,
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

function groupsTable() {
  return { select: () => ({ eq: () => ({ single: () => Promise.resolve(groupsSelectResult) }) }) }
}
function paymentsTable() {
  return { insert: () => Promise.resolve(paymentsInsertResult) }
}

const spill = vi.fn()

function renderPage() {
  return render(
    <CurrencyProvider>
      <InkContext.Provider value={{ covering: false, spill }}>
        <RecordPayment />
      </InkContext.Provider>
    </CurrencyProvider>
  )
}

let groupsSelectResult
let paymentsInsertResult

// Dave has left the group — hidden unless "Show people who've left" is ticked.
const MEMBERS = [
  { id: 'member-alice', name: 'Alice', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-bob', name: 'Bob', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-carol', name: 'Carol', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-dave', name: 'Dave', avatarIcon: null, isGuest: false, active: false },
]

beforeEach(() => {
  groupsSelectResult = { data: { id: 'group-1', name: 'Beach Trip' }, error: null }
  paymentsInsertResult = { error: null }
  mockFrom.mockReset().mockImplementation((table) => (table === 'groups' ? groupsTable() : paymentsTable()))
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  mockNavigate.mockReset()
  spill.mockReset().mockImplementation(({ onCovered }) => onCovered())
  mockRpc.mockReset().mockResolvedValue({ data: [], error: null })
  unfinished.length = 0
  localStorage.clear()
  // Straight to the end of every movement, unless a test asks otherwise.
  stubMotion(false)
})
afterEach(() => vi.unstubAllGlobals())

function stubMotion(moves) {
  vi.stubGlobal('matchMedia', (query) => ({
    matches: !moves && query.includes('reduce'),
    addEventListener() {},
    removeEventListener() {},
  }))
}

const amountField = () => screen.getByPlaceholderText('0.00')
// The one that says who's on a side, whatever the look.
const side = (which) => screen.getByRole('button', { name: which === 'from' ? /(Choose who paid| paid\. Change)$/ : /(Choose who got it| got it\. Change)$/ })
async function choose(user, which, name) {
  await user.click(side(which))
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: new RegExp(`^${name}`) }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}
const loaded = () => screen.findByRole('link', { name: 'Beach Trip' })

// Everything but the ring works the same in the two looks with a drawer.
describe.each(['faces', 'slip'])('RecordPayment — %s', (look) => {
  beforeEach(() => setPaymentLook(look))

  it("shows the group's name in the back button once it loads", async () => {
    renderPage()
    expect(await loaded()).toBeInTheDocument()
  })

  it('says which bills can still change what is owed', async () => {
    unfinished.push({ id: 'b1', title: 'Market' })
    renderPage()
    expect(await screen.findByText('Market isn’t finished yet, so this can still change.')).toBeInTheDocument()
  })

  it('keeps Record payment disabled until both people and a valid amount are set', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await loaded()

    expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled()
    await choose(user, 'from', 'Alice')
    await choose(user, 'to', 'Bob')
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled() // no amount yet
    for (const bad of ['0', '-5', '0.001', 'abc']) {
      await user.clear(amountField())
      await user.type(amountField(), bad)
      expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled()
    }
    await user.clear(amountField())
    await user.type(amountField(), '12,50')
    expect(screen.getByRole('button', { name: 'Record €12.50' })).toBeEnabled()
  })

  it('swaps the two when you pick who is already on the other side, or press the arrows', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await loaded()
    await choose(user, 'from', 'Alice')
    await choose(user, 'to', 'Bob')
    await choose(user, 'to', 'Alice')
    expect(side('from')).toHaveAccessibleName('Bob paid. Change')
    expect(side('to')).toHaveAccessibleName('Alice got it. Change')

    await user.click(screen.getByRole('button', { name: 'Swap who paid and who got it' }))
    expect(side('from')).toHaveAccessibleName('Alice paid. Change')
  })

  it('records the payment with the right ids and amount, then navigates back to the group', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await loaded()

    await choose(user, 'from', 'Alice')
    await choose(user, 'to', 'Bob')
    await user.type(amountField(), '12.50')
    await user.click(screen.getByRole('button', { name: /^Record €/ }))

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/groups/group-1', {
        replace: true,
        state: { notice: 'Payment recorded. Alice paid Bob €12.50.', confirmed: true },
      })
    )
    expect(mockFrom).toHaveBeenCalledWith('payments')
  })

  it('says so in ink first, and stays where you went if you go back meanwhile', async () => {
    spill.mockReset()
    const user = userEvent.setup({ delay: null })
    const { unmount } = renderPage()
    await loaded()
    await choose(user, 'from', 'Alice')
    await choose(user, 'to', 'Bob')
    await user.type(amountField(), '12.50')
    await user.click(screen.getByRole('button', { name: /^Record €/ }))

    await waitFor(() => expect(spill).toHaveBeenCalledWith(expect.objectContaining({ title: 'Alice paid Bob', amount: '€12.50' })))
    // Can't be sent twice while the ink spreads.
    expect(screen.getByRole('button', { name: 'Recording…' })).toBeDisabled()
    expect(mockNavigate).not.toHaveBeenCalled()
    unmount()
    spill.mock.calls[0][0].onCovered()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('shows an error and stays put when recording the payment fails', async () => {
    const user = userEvent.setup({ delay: null })
    paymentsInsertResult = { error: { message: 'could not record payment' } }
    renderPage()
    await loaded()

    await choose(user, 'from', 'Alice')
    await choose(user, 'to', 'Bob')
    await user.type(amountField(), '12.50')
    await user.click(screen.getByRole('button', { name: /^Record €/ }))

    expect(await screen.findByText('could not record payment')).toBeInTheDocument()
    expect(spill).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()

    // And it can be sent again.
    paymentsInsertResult = { error: null }
    await user.click(screen.getByRole('button', { name: /^Record €/ }))
    await waitFor(() => expect(spill).toHaveBeenCalledOnce())
  })

  it("shows an error when the group itself can't be loaded", async () => {
    groupsSelectResult = { data: null, error: { message: 'network error' } }
    renderPage()
    expect(await screen.findByText(/Couldn't load this group: network error/)).toBeInTheDocument()
  })

  it('bounces back to the groups list, with a notice, when the group has been deleted', async () => {
    groupsSelectResult = {
      data: null,
      error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
    }
    renderPage()
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/', { state: { notice: 'This group is no longer available.' } })
    )
  })

  it("shows an error when the group's members can't be loaded", async () => {
    mockFetchAllGroupMembers.mockRejectedValue(new Error('members query failed'))
    renderPage()
    expect(await screen.findByText(/Couldn't load this group's members: members query failed/)).toBeInTheDocument()
  })
})

describe('RecordPayment — circle', () => {
  beforeEach(() => setPaymentLook('circle'))
  const seat = (name) => screen.getByRole('button', { name: new RegExp(`^${name}`) })

  it('takes a tap for who paid, one for who got it, and a third to start again', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await loaded()
    expect(screen.getByRole('heading', { name: 'Who paid?' })).toBeInTheDocument()

    await user.click(seat('Alice'))
    expect(screen.getByRole('heading', { name: 'Alice paid…' })).toBeInTheDocument()
    await user.click(seat('Bob'))
    expect(screen.getByRole('heading', { name: 'Alice paid Bob' })).toBeInTheDocument()
    expect(seat('Alice')).toHaveAttribute('aria-pressed', 'true')
    expect(seat('Bob')).toHaveAccessibleName(/got it$/)

    await user.click(seat('Carol'))
    expect(screen.getByRole('heading', { name: 'Carol paid…' })).toBeInTheDocument()
    await user.click(seat('Carol'))
    expect(screen.getByRole('heading', { name: 'Who paid?' })).toBeInTheDocument()
  })

  it('clears whoever got it too, when tapped with nobody paying yet', async () => {
    mockFetchAllGroupMembers.mockResolvedValue(MEMBERS.map((m) => (m.id === 'member-alice' ? { ...m, userId: 'user-me' } : m)))
    const owed = { 'member-alice': 20, 'member-bob': -12, 'member-carol': -8 }
    mockRpc.mockResolvedValue({ data: Object.entries(owed).map(([member_id, balance]) => ({ member_id, balance: String(balance) })), error: null })
    const user = userEvent.setup({ delay: null })
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Who paid you?' })).toBeInTheDocument()
    await user.click(seat('You'))
    expect(screen.getByRole('heading', { name: 'Who paid?' })).toBeInTheDocument()
  })

  it('takes a drag from one to the other, and leaves things alone when dropped on nobody', async () => {
    renderPage()
    await loaded()
    const centre = (name) => {
      const { left, top, width } = seat(name).style
      return { clientX: parseFloat(left) + parseFloat(width) / 2, clientY: parseFloat(top) + 29 }
    }
    const drag = (name, to) => {
      const at = { pointerId: 1, button: 0 }
      fireEvent.pointerDown(seat(name), { ...at, ...centre(name) })
      fireEvent.pointerMove(window, { ...at, ...to })
      fireEvent.pointerUp(window, { ...at, ...to })
    }
    drag('Bob', centre('Carol'))
    expect(screen.getByRole('heading', { name: 'Bob paid Carol' })).toBeInTheDocument()
    drag('Alice', { clientX: 179, clientY: 170 })
    expect(screen.getByRole('heading', { name: 'Bob paid Carol' })).toBeInTheDocument()
    // On the name under a face counts too.
    const { clientX, clientY } = centre('Carol')
    drag('Alice', { clientX: clientX + 10, clientY: clientY + 50 })
    expect(screen.getByRole('heading', { name: 'Alice paid Carol' })).toBeInTheDocument()
  })

  it('records the payment', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await loaded()
    await user.click(seat('Alice'))
    await user.click(seat('Bob'))
    await user.type(amountField(), '5')
    await user.click(screen.getByRole('button', { name: 'Record €5.00' }))
    await waitFor(() => expect(spill).toHaveBeenCalledWith(expect.objectContaining({ title: 'Alice paid Bob', amount: '€5.00' })))
  })

  it('forgets a drag when another finger lands, and takes none while saving', async () => {
    const { container } = renderPage()
    await loaded()
    fireEvent.pointerDown(seat('Alice'), { pointerId: 1, button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 60, clientY: 60 })
    expect(container.querySelector('.is-dragging')).not.toBeNull()
    fireEvent.pointerDown(seat('Bob'), { pointerId: 2, button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(window, { pointerId: 2, clientX: 60, clientY: 60 })
    expect(container.querySelector('.is-dragging')).toBeNull()
    fireEvent.pointerUp(window, { pointerId: 2 })

    // Nor does one go on that had begun before.
    fireEvent.pointerDown(seat('Alice'), { pointerId: 1, button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 60, clientY: 60 })
    expect(container.querySelector('.is-dragging')).not.toBeNull()
    container.querySelector('fieldset').disabled = true
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 90, clientY: 60 })
    expect(container.querySelector('.is-dragging')).toBeNull()
    fireEvent.pointerDown(seat('Alice'), { pointerId: 3, button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(window, { pointerId: 3, clientX: 60, clientY: 60 })
    expect(container.querySelector('.is-dragging')).toBeNull()
  })

  it('is face to face in a group too big for a circle', async () => {
    mockFetchAllGroupMembers.mockResolvedValue(
      Array.from({ length: 13 }, (_, i) => ({ id: `m${i}`, name: `Person ${i}`, avatarIcon: null, isGuest: false, active: true }))
    )
    renderPage()
    await loaded()
    await waitFor(() => expect(side('from')).toBeInTheDocument())
  })
})

describe('RecordPayment — people who have left', () => {
  it('only offers current members until asked, and records a payment with one who left', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await loaded()
    await user.click(side('from'))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: /^Dave/ })).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Show people who’ve left' }))
    expect(within(dialog).queryByRole('button', { name: 'Show people who’ve left' })).toBeNull()
    // The button went away: the keyboard stays inside the drawer.
    await waitFor(() => expect(dialog).toHaveFocus())
    await user.click(within(dialog).getByRole('button', { name: /^Dave \(left\)/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await choose(user, 'to', 'Alice')
    await user.type(amountField(), '8')
    await user.click(screen.getByRole('button', { name: /^Record €/ }))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/groups/group-1', expect.anything()))
  })

  it.each(PAYMENT_LOOKS)("doesn't offer it when nobody has left (%s)", async (look) => {
    setPaymentLook(look)
    mockFetchAllGroupMembers.mockResolvedValue(MEMBERS.filter((m) => m.active))
    const user = userEvent.setup({ delay: null })
    renderPage()
    await loaded()
    if (look !== 'circle') await user.click(side('from'))
    expect(screen.queryByRole('button', { name: /who’ve left/ })).toBeNull()
  })

  it('has it under the circle too', async () => {
    setPaymentLook('circle')
    const user = userEvent.setup({ delay: null })
    renderPage()
    await loaded()
    await user.click(screen.getByRole('button', { name: 'Show people who’ve left' }))
    expect(screen.getByRole('button', { name: /^Dave/ })).toBeInTheDocument()
  })
})

describe('RecordPayment — suggestions', () => {
  const withMe = MEMBERS.map((m) => (m.id === 'member-alice' ? { ...m, userId: 'user-me' } : m))
  const balances = (byId) => ({
    data: Object.entries(byId).map(([member_id, balance]) => ({ member_id, balance: String(balance) })),
    error: null,
  })
  beforeEach(() => {
    groupViewCache.clear()
    mockFetchAllGroupMembers.mockResolvedValue(withMe)
  })

  it('starts on you paying the one person you owe, and fills in the amount on request', async () => {
    mockRpc.mockResolvedValue(balances({ 'member-alice': -12.5, 'member-bob': 12.5 }))
    const user = userEvent.setup({ delay: null })
    renderPage()
    await waitFor(() => expect(side('from')).toHaveAccessibleName('You paid. Change'))
    expect(side('to')).toHaveAccessibleName('Bob got it. Change')
    expect(screen.getByText('You owe €12.50 in total')).toBeInTheDocument()
    // Nothing is filled in, or can be recorded, without you.
    expect(amountField()).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'All of it €12.50' }))
    expect(amountField()).toHaveValue('12.50')
    expect(screen.queryByRole('button', { name: /^All of it/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Record €12.50' })).toBeEnabled()
    // The button goes away once used, without losing the keyboard's place.
    expect(screen.getByText("After this you're even")).toHaveFocus()
  })

  it("starts on the person paying you when you're only owed", async () => {
    mockRpc.mockResolvedValue(balances({ 'member-alice': 8, 'member-carol': -8 }))
    renderPage()
    await waitFor(() => expect(side('from')).toHaveAccessibleName('Carol paid. Change'))
    expect(side('to')).toHaveAccessibleName('You got it. Change')
  })

  it('offers whoever might be paying you back, and fills in the whole debt', async () => {
    mockRpc.mockResolvedValue(balances({ 'member-alice': 20, 'member-bob': -12.5, 'member-carol': -7.5 }))
    const user = userEvent.setup({ delay: null })
    renderPage()
    expect(await screen.findByText('Paying you back?')).toBeInTheDocument()
    expect(side('from')).toHaveAccessibleName('Choose who paid')

    await user.click(screen.getByRole('button', { name: 'Carol paid you €7.50' }))
    expect(side('from')).toHaveAccessibleName('Carol paid. Change')
    expect(amountField()).toHaveValue('7.50')
    expect(screen.getByText('After this Carol is even')).toBeInTheDocument()
  })

  it('waits for the members too, so somebody new can be suggested', async () => {
    groupViewCache.set('group-1', { group: { id: 'group-1', name: 'Beach Trip' }, allMembers: withMe.filter((m) => m.id !== 'member-bob') })
    let answer
    mockFetchAllGroupMembers.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    mockRpc.mockResolvedValue(balances({ 'member-alice': -12.5, 'member-bob': 12.5 }))
    renderPage()
    await act(async () => {})
    expect(side('to')).toHaveAccessibleName('Choose who got it')
    await act(async () => answer(withMe))
    expect(side('to')).toHaveAccessibleName('Bob got it. Change')
  })

  it.each([['0.005', 0.01], ['10+5', 15]])('records %s as %d', async (typed, amount) => {
    const insert = vi.fn(() => Promise.resolve({ error: null }))
    mockFrom.mockImplementation((table) => (table === 'groups' ? groupsTable() : { insert }))
    mockRpc.mockResolvedValue(balances({ 'member-alice': -12.5, 'member-bob': 12.5 }))
    const user = userEvent.setup({ delay: null })
    renderPage()
    await waitFor(() => expect(side('to')).toHaveAccessibleName('Bob got it. Change'))
    // Less than half a cent is nothing.
    await user.type(amountField(), '0.004')
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled()
    await user.clear(amountField())
    await user.type(amountField(), typed)
    await user.click(screen.getByRole('button', { name: `Record €${amount.toFixed(2)}` }))
    expect(insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ from_member: 'member-alice', to_member: 'member-bob', amount }))
  })

  it('gives the payment no sign on the slip until the balances are known', async () => {
    setPaymentLook('slip')
    mockRpc.mockReturnValue(new Promise(() => {}))
    const user = userEvent.setup({ delay: null })
    renderPage()
    await loaded()
    await choose(user, 'from', 'Bob')
    await user.type(amountField(), '5')
    expect(screen.getByText('This payment').parentElement).toHaveTextContent('This payment€5.00')
  })

  it('says what is left in total, on the slip too', async () => {
    setPaymentLook('slip')
    mockRpc.mockResolvedValue(balances({ 'member-alice': 20, 'member-bob': -20 }))
    const user = userEvent.setup({ delay: null })
    renderPage()
    const slip = (await screen.findByText('Bob owes')).closest('div')
    await user.type(amountField(), '5')
    expect(slip).toHaveTextContent('Bob owes€20.00This payment-€5.00Bob will owe€15.00')
  })

  it("never changes what you've picked when the balances arrive late", async () => {
    let answer
    mockRpc.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const user = userEvent.setup({ delay: null })
    renderPage()
    await loaded()
    await choose(user, 'from', 'Carol')
    await act(async () => answer(balances({ 'member-alice': -12.5, 'member-bob': 12.5 })))
    expect(side('from')).toHaveAccessibleName('Carol paid. Change')
    expect(side('to')).toHaveAccessibleName('Choose who got it')
  })

  it('online, ignores the saved balances and waits for fresh ones', async () => {
    groupViewCache.set('group-1', {
      group: { id: 'group-1', name: 'Beach Trip' },
      allMembers: withMe,
      settlement: [{ from: 'member-alice', to: 'member-bob', amount: 5 }],
    })
    let answer
    mockRpc.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    renderPage()
    expect(side('to')).toHaveAccessibleName('Choose who got it')
    expect(screen.queryByText(/You owe/)).toBeNull()
    await act(async () => answer(balances({ 'member-alice': -9, 'member-carol': 9 })))
    expect(side('to')).toHaveAccessibleName('Carol got it. Change')
  })

  it('never fills in who to pay after an amount was typed', async () => {
    let answer
    mockRpc.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const user = userEvent.setup({ delay: null })
    renderPage()
    await loaded()
    await user.type(amountField(), '5')
    await act(async () => answer(balances({ 'member-alice': -12.5, 'member-bob': 12.5 })))
    expect(side('from')).toHaveAccessibleName('Choose who paid')
    expect(side('to')).toHaveAccessibleName('Choose who got it')
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled()
  })

  it('never swaps a suggestion already on screen when the connection comes back', async () => {
    groupViewCache.set('group-1', {
      group: { id: 'group-1', name: 'Beach Trip' },
      allMembers: withMe,
      settlement: [{ from: 'member-alice', to: 'member-bob', amount: 5 }],
    })
    mockRpc.mockResolvedValue(balances({ 'member-alice': -9, 'member-carol': 9 }))
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    act(() => void window.dispatchEvent(new Event('offline')))
    renderPage()
    expect(side('to')).toHaveAccessibleName('Bob got it. Change')

    onLine.mockReturnValue(true)
    await act(async () => void window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(mockRpc).toHaveBeenCalled())
    await act(async () => {})
    expect(side('to')).toHaveAccessibleName('Bob got it. Change')
    onLine.mockRestore()
  })

  it("works as before when the balances can't be loaded", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockResolvedValue({ data: null, error: { message: 'down' } })
    renderPage()
    await loaded()
    expect(side('from')).toHaveAccessibleName('Choose who paid')
    expect(screen.queryByText('down')).toBeNull()
  })
})

describe('RecordPayment offline drafts', () => {
  const originalIndexedDb = globalThis.indexedDB
  const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

  beforeEach(() => {
    globalThis.indexedDB = createFakeIndexedDb()
    setActiveOfflineUser('user-me')
    clearOutboxMemoryState()
    clearAllLruCaches()
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
  })

  afterEach(() => {
    clearOutboxMemoryState()
    clearAllLruCaches()
    globalThis.indexedDB = originalIndexedDb
    if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
    else delete window.navigator.onLine
  })

  it('saves a payment draft, blocks invalid amounts, deduplicates same-tick double submit, and guards storage/uncached failures', async () => {
    groupViewCache.set('group-1', {
      group: { id: 'group-1', name: 'Beach Trip' },
      allMembers: MEMBERS.slice(0, 2),
    })
    const user = userEvent.setup({ delay: null })
    const { container, unmount } = renderPage()
    expect(
      screen.getByText("You're offline — this payment will save as a draft and sync when you reconnect.")
    ).toBeInTheDocument()

    const submitBtn = container.querySelector('form button[type="submit"]')
    const form = container.querySelector('form')
    await choose(user, 'from', 'Alice')
    await choose(user, 'to', 'Bob')

    // Zero & negative amounts disabled
    for (const bad of ['0', '-3']) {
      await user.clear(amountField())
      await user.type(amountField(), bad)
      expect(submitBtn).toBeDisabled()
    }

    // Storage failure shows .status-error and keeps input
    await user.clear(amountField())
    await user.type(amountField(), '12,35')
    globalThis.indexedDB = undefined
    await user.click(submitBtn)
    await waitFor(() => expect(container.querySelector('.status-error')).not.toBeNull())
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(amountField()).toHaveValue('12,35')

    // Double submit in the same tick enqueues only one draft
    globalThis.indexedDB = createFakeIndexedDb()
    fireEvent.submit(form)
    fireEvent.submit(form)
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/groups/group-1', {
        replace: true,
        state: { notice: 'Payment saved offline — will sync when you reconnect.', confirmed: true },
      })
    )
    expect(spill).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Alice paid Bob', caption: 'Saved offline' }))
    await new Promise((r) => setTimeout(r, 30))
    const drafts = await readOutboxEntries('user-me')
    expect(drafts).toHaveLength(1)
    expect(drafts[0].type).toBe('create_payment')
    expect(drafts[0].payload).toMatchObject({ fromMember: 'member-alice', toMember: 'member-bob', amount: 12.35 })
    expect(mockFrom).not.toHaveBeenCalled()
    unmount()

    // Fewer than 2 cached members stays disabled offline
    groupViewCache.set('group-1', { group: { id: 'group-1', name: 'Beach Trip' }, allMembers: [MEMBERS[0]] })
    const singleView = renderPage()
    expect(screen.getByText(OFFLINE_READ_ONLY_MESSAGE)).toBeInTheDocument()
    expect(amountField()).toBeDisabled()
    expect(singleView.container.querySelector('form button[type="submit"]')).toBeDisabled()
  })
})

describe('RecordPayment — what moves', () => {
  it.each(PAYMENT_LOOKS)('shows the money going across before the ink (%s)', async (look) => {
    setPaymentLook(look)
    stubMotion(true)
    mockFetchAllGroupMembers.mockResolvedValue(MEMBERS.map((m) => (m.id === 'member-alice' ? { ...m, userId: 'user-me' } : m)))
    mockRpc.mockResolvedValue({ data: [{ member_id: 'member-alice', balance: '9' }, { member_id: 'member-bob', balance: '-9' }], error: null })
    const { container } = renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^All of it/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Record €9.00' }))

    await waitFor(() => expect(container.querySelector(look === 'slip' ? '.pay-stamp' : '.pay-coin')).not.toBeNull())
    expect(spill).not.toHaveBeenCalled()
    await waitFor(() => expect(spill).toHaveBeenCalledOnce(), { timeout: 2000 })
  })

  it('never shows the ink if you leave while it goes across', async () => {
    stubMotion(true)
    mockFetchAllGroupMembers.mockResolvedValue(MEMBERS.map((m) => (m.id === 'member-alice' ? { ...m, userId: 'user-me' } : m)))
    mockRpc.mockResolvedValue({ data: [{ member_id: 'member-alice', balance: '9' }, { member_id: 'member-bob', balance: '-9' }], error: null })
    const { container, unmount } = renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^All of it/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Record €9.00' }))
    await waitFor(() => expect(container.querySelector('.pay-coin')).not.toBeNull())
    unmount()
    await new Promise((r) => setTimeout(r, 1100))
    expect(spill).not.toHaveBeenCalled()
  })
})
