import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecordPayment from './RecordPayment'
import { setGroupViewPreferences } from '../lib/groupViewPreferences'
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
vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom, rpc: mockRpc } }))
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
  // Real, localStorage-backed preference module (same as
  // avatarIconCache/groupRosterCache elsewhere in this suite) — reset to
  // the documented default rather than mocked, so each test starts from a
  // known layout regardless of what an earlier test set it to.
  localStorage.clear()
  setGroupViewPreferences({ paymentFormLayout: 'dropdowns' })
})

describe('RecordPayment — dropdowns layout', () => {
  it("shows the group's name in the back button once it loads", async () => {
    renderPage()
    expect(await screen.findByRole('link', { name: 'Beach Trip' })).toBeInTheDocument()
  })

  it('keeps Record payment disabled until both people and a valid amount are set', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await screen.findByRole('link', { name: 'Beach Trip' })

    const submitBtn = screen.getByRole('button', { name: 'Record payment' })
    expect(submitBtn).toBeDisabled()

    await user.selectOptions(screen.getByLabelText('Who paid'), 'member-alice')
    expect(submitBtn).toBeDisabled() // no recipient or amount yet

    await user.selectOptions(screen.getByLabelText('Who received it'), 'member-bob')
    expect(submitBtn).toBeDisabled() // no amount yet

    await user.type(screen.getByPlaceholderText('0.00'), '12.50')
    expect(submitBtn).not.toBeDisabled()
  })

  it("disables a person on one side once they're picked on the other", async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await screen.findByRole('link', { name: 'Beach Trip' })

    await user.selectOptions(screen.getByLabelText('Who received it'), 'member-alice')

    const whoPaidAliceOption = screen.getAllByRole('option', { name: 'Alice' })[0]
    expect(whoPaidAliceOption).toBeDisabled()
  })

  it('keeps Submit disabled for zero or negative amounts', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await screen.findByRole('link', { name: 'Beach Trip' })

    await user.selectOptions(screen.getByLabelText('Who paid'), 'member-alice')
    await user.selectOptions(screen.getByLabelText('Who received it'), 'member-bob')

    const amountInput = screen.getByPlaceholderText('0.00')
    await user.type(amountInput, '0')
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled()

    await user.clear(amountInput)
    await user.type(amountInput, '-5')
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled()
  })

  it('records the payment with the right ids and amount, then navigates back to the group', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await screen.findByRole('link', { name: 'Beach Trip' })

    await user.selectOptions(screen.getByLabelText('Who paid'), 'member-alice')
    await user.selectOptions(screen.getByLabelText('Who received it'), 'member-bob')
    await user.type(screen.getByPlaceholderText('0.00'), '12.50')
    await user.click(screen.getByRole('button', { name: 'Record payment' }))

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
    await screen.findByRole('link', { name: 'Beach Trip' })
    await user.selectOptions(screen.getByLabelText('Who paid'), 'member-alice')
    await user.selectOptions(screen.getByLabelText('Who received it'), 'member-bob')
    await user.type(screen.getByPlaceholderText('0.00'), '12.50')
    await user.click(screen.getByRole('button', { name: 'Record payment' }))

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
    await screen.findByRole('link', { name: 'Beach Trip' })

    await user.selectOptions(screen.getByLabelText('Who paid'), 'member-alice')
    await user.selectOptions(screen.getByLabelText('Who received it'), 'member-bob')
    await user.type(screen.getByPlaceholderText('0.00'), '12.50')
    await user.click(screen.getByRole('button', { name: 'Record payment' }))

    expect(await screen.findByText('could not record payment')).toBeInTheDocument()
    expect(spill).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()

    // And it can be sent again.
    paymentsInsertResult = { error: null }
    await user.click(screen.getByRole('button', { name: 'Record payment' }))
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

describe('RecordPayment — avatars layout', () => {
  beforeEach(() => {
    setGroupViewPreferences({ paymentFormLayout: 'avatars' })
  })

  it('picks a payer and recipient by tapping their avatar', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await screen.findByRole('link', { name: 'Beach Trip' })

    // Each member's avatar appears twice — once in the "Who paid" row,
    // once in "Paid to" — with no visible text of its own (just an
    // aria-label), so rows are found via a known button's own ancestor
    // rather than by text.
    const [whoPaidRow, paidToRow] = screen.getAllByRole('button', { name: 'Alice' }).map((btn) => btn.closest('.avatar-row'))
    await user.click(screen.getAllByRole('button', { name: 'Alice' })[0])
    await user.click(screen.getAllByRole('button', { name: 'Bob' })[1])

    expect(within(whoPaidRow).getByRole('button', { name: 'Alice' })).toHaveClass('active')
    expect(within(paidToRow).getByRole('button', { name: 'Bob' })).toHaveClass('active')
  })

  it('disables a person on the opposite row once picked on this one, in both directions', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await screen.findByRole('link', { name: 'Beach Trip' })

    const [whoPaidAlice, paidToAlice] = screen.getAllByRole('button', { name: 'Alice' })
    await user.click(whoPaidAlice)
    // Picking Alice as payer disables her on the "paid to" side. pick()
    // also has a branch that clears the *other* side if the same person
    // were already picked there, but there's no way to trigger it through
    // this layout's own UI: whichever button that would take is exactly
    // the one this disabled attribute has already blocked — so that
    // branch is unreachable here, not a gap in this test.
    expect(paidToAlice).toBeDisabled()

    // Same guarantee in the other direction: picking someone as recipient
    // disables them as a payer option.
    const [whoPaidBob, paidToBob] = screen.getAllByRole('button', { name: 'Bob' })
    await user.click(paidToBob)
    expect(whoPaidBob).toBeDisabled()
  })
})

describe('RecordPayment — people who have left', () => {
  const pastOption = () => screen.queryAllByRole('option', { name: 'Dave (left)' })

  it('only offers current members by default', async () => {
    renderPage()
    await screen.findByRole('link', { name: 'Beach Trip' })
    await screen.findAllByRole('option', { name: 'Alice' })

    expect(pastOption()).toHaveLength(0)
    expect(screen.getByRole('checkbox', { name: "Show people who've left" })).not.toBeChecked()
  })

  it('offers them, marked as having left, once the option is ticked — and records a payment with them', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await screen.findByRole('link', { name: 'Beach Trip' })

    await user.click(await screen.findByRole('checkbox', { name: "Show people who've left" }))
    expect(pastOption()).toHaveLength(2) // once per dropdown

    await user.selectOptions(screen.getByLabelText('Who paid'), 'member-dave')
    await user.selectOptions(screen.getByLabelText('Who received it'), 'member-alice')
    await user.type(screen.getByPlaceholderText('0.00'), '8')
    await user.click(screen.getByRole('button', { name: 'Record payment' }))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/groups/group-1', expect.anything()))
  })

  it('drops a picked past member when the option is unticked again', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await screen.findByRole('link', { name: 'Beach Trip' })
    const toggle = await screen.findByRole('checkbox', { name: "Show people who've left" })

    await user.click(toggle)
    await user.selectOptions(screen.getByLabelText('Who paid'), 'member-dave')
    await user.selectOptions(screen.getByLabelText('Who received it'), 'member-alice')
    await user.click(toggle)

    expect(screen.getByLabelText('Who paid')).toHaveValue('')
    expect(screen.getByLabelText('Who received it')).toHaveValue('member-alice')
  })

  it("doesn't show the option at all when nobody has left", async () => {
    mockFetchAllGroupMembers.mockResolvedValue(MEMBERS.filter((m) => m.active))
    renderPage()
    await screen.findByRole('link', { name: 'Beach Trip' })
    await screen.findAllByRole('option', { name: 'Alice' })

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('works the same in the avatars layout', async () => {
    setGroupViewPreferences({ paymentFormLayout: 'avatars' })
    const user = userEvent.setup({ delay: null })
    renderPage()
    await screen.findByRole('link', { name: 'Beach Trip' })
    await screen.findAllByRole('button', { name: 'Alice' })
    expect(screen.queryAllByRole('button', { name: 'Dave (left)' })).toHaveLength(0)

    await user.click(screen.getByRole('checkbox', { name: "Show people who've left" }))
    const daves = screen.getAllByRole('button', { name: 'Dave (left)' })
    expect(daves).toHaveLength(2)
    expect(daves[0]).toHaveClass('former')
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
    await waitFor(() => expect(screen.getByLabelText('Who paid')).toHaveValue('member-alice'))
    expect(screen.getByLabelText('Who received it')).toHaveValue('member-bob')
    expect(screen.getByText(/You owe Bob/)).toHaveTextContent('You owe Bob €12.50.')
    // Nothing is filled in, or can be recorded, without you.
    expect(screen.getByPlaceholderText('0.00')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Use this amount' }))
    expect(screen.getByPlaceholderText('0.00')).toHaveValue('12.50')
    expect(screen.queryByRole('button', { name: 'Use this amount' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeEnabled()
  })

  it("starts on the person paying you when you're only owed", async () => {
    mockRpc.mockResolvedValue(balances({ 'member-alice': 8, 'member-carol': -8 }))
    renderPage()
    await waitFor(() => expect(screen.getByLabelText('Who paid')).toHaveValue('member-carol'))
    expect(screen.getByLabelText('Who received it')).toHaveValue('member-alice')
  })

  it("never changes what you've picked when the balances arrive late", async () => {
    let answer
    mockRpc.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const user = userEvent.setup({ delay: null })
    renderPage()
    await screen.findAllByRole('option', { name: 'Carol' })
    await user.selectOptions(screen.getByLabelText('Who paid'), 'member-carol')
    await act(async () => answer(balances({ 'member-alice': -12.5, 'member-bob': 12.5 })))
    expect(screen.getByLabelText('Who paid')).toHaveValue('member-carol')
    expect(screen.getByLabelText('Who received it')).toHaveValue('')
  })

  it('online, ignores the saved balances and waits for fresh ones', async () => {
    groupViewCache.set('group-1', {
      group: { id: 'group-1', name: 'Beach Trip' },
      allMembers: withMe,
      settlement: [{ from: 'member-alice', to: 'member-bob', amount: 5 }],
    })
    let answer
    mockRpc.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const user = userEvent.setup({ delay: null })
    renderPage()
    expect(screen.getByLabelText('Who received it')).toHaveValue('')
    expect(screen.queryByText(/You owe/)).toBeNull()
    await act(async () => answer(balances({ 'member-alice': -9, 'member-carol': 9 })))
    expect(screen.getByLabelText('Who received it')).toHaveValue('member-carol')
    // The button goes away once used, without losing the keyboard's place.
    await user.click(screen.getByRole('button', { name: 'Use this amount' }))
    expect(screen.getByText(/You owe Carol/).closest('p')).toHaveFocus()
  })

  it('never fills in who to pay after an amount was typed', async () => {
    let answer
    mockRpc.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const user = userEvent.setup({ delay: null })
    renderPage()
    await screen.findAllByRole('option', { name: 'Carol' })
    await user.type(screen.getByPlaceholderText('0.00'), '5')
    await act(async () => answer(balances({ 'member-alice': -12.5, 'member-bob': 12.5 })))
    expect(screen.getByLabelText('Who paid')).toHaveValue('')
    expect(screen.getByLabelText('Who received it')).toHaveValue('')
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
    expect(screen.getByLabelText('Who received it')).toHaveValue('member-bob')

    onLine.mockReturnValue(true)
    await act(async () => void window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(mockRpc).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.getByLabelText('Who received it')).toHaveValue('member-bob')
    onLine.mockRestore()
  })

  it("works as before when the balances can't be loaded", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockResolvedValue({ data: null, error: { message: 'down' } })
    renderPage()
    await screen.findAllByRole('option', { name: 'Alice' })
    expect(screen.getByLabelText('Who paid')).toHaveValue('')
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
    await user.selectOptions(screen.getByLabelText('Who paid'), 'member-alice')
    await user.selectOptions(screen.getByLabelText('Who received it'), 'member-bob')

    // Zero & negative amounts disabled
    for (const bad of ['0', '-3']) {
      await user.clear(screen.getByPlaceholderText('0.00'))
      await user.type(screen.getByPlaceholderText('0.00'), bad)
      expect(submitBtn).toBeDisabled()
    }

    // Storage failure shows .status-error and keeps input
    await user.clear(screen.getByPlaceholderText('0.00'))
    await user.type(screen.getByPlaceholderText('0.00'), '12,35')
    globalThis.indexedDB = undefined
    await user.click(submitBtn)
    await waitFor(() => expect(container.querySelector('.status-error')).not.toBeNull())
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('0.00')).toHaveValue('12,35')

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
    expect(screen.getByPlaceholderText('0.00')).toBeDisabled()
    expect(singleView.container.querySelector('form button[type="submit"]')).toBeDisabled()
  })
})
