import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import History from './History'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupHistoryCache } from '../lib/groupHistoryCache'
import { HISTORY_LOOKS, setHistoryLook } from '../lib/paymentLooks'
import { setActiveOfflineUser } from '../lib/offlineDb'
import { clearOutboxMemoryState, enqueuePaymentDraft } from '../lib/offlineOutbox'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'

const { live, mockFrom, mockFetchAllGroupMembers, mockNavigate, place, turn } = vi.hoisted(() => ({
  live: {},
  mockFrom: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
  mockNavigate: vi.fn(),
  place: { state: null },
  turn: { turnIntoBills: vi.fn(), sayRealBills: vi.fn() },
}))
vi.mock('../lib/turnedBills', () => turn)

vi.mock('../supabaseClient', () => {
  const channel = {
    on: (_event, { table }, callback) => {
      live[table] = callback
      return channel
    },
    subscribe: () => channel,
  }
  return { supabase: { from: mockFrom, channel: () => channel, removeChannel: () => {} } }
})
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' }, session: {} }) }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => mockNavigate,
  useLocation: () => place,
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const MEMBERS = [
  { id: 'me', userId: 'user-me', name: 'Alice', active: true },
  { id: 'luca', userId: 'user-luca', name: 'Luca', active: true },
  { id: 'marta', userId: null, name: 'Marta', active: true },
  { id: 'gone', userId: 'user-gone', name: 'Dave', active: false },
]
const pay = (id, from_member, to_member, amount, day, created_by = 'user-me') => ({
  id,
  from_member,
  to_member,
  amount,
  created_by,
  created_at: new Date(`${day}T09:15:00`).toISOString(),
})
const PAYMENTS = [
  pay('p1', 'luca', 'me', '10.00', '2025-12-18', 'user-luca'),
  pay('p2', 'me', 'marta', '25.50', '2025-12-14'),
  pay('p3', 'marta', 'luca', '15.00', '2025-11-02'),
]

let payments
let deleteResult
// Keeps the answers to what's asked from now on until it resolves.
let held
const deleted = vi.fn()

function paymentsTable() {
  const rows = {
    eq: () => rows,
    order: () => rows,
    range: (from, to) => {
      const answer = { data: payments.slice(from, to + 1), count: payments.length, error: null }
      return held ? held.then(() => answer) : Promise.resolve(answer)
    },
  }
  return {
    select: () => rows,
    delete: () => ({
      eq: (_column, id) => {
        deleted(id)
        if (!deleteResult.error && typeof deleteResult !== 'function') payments = payments.filter((p) => p.id !== id)
        return typeof deleteResult === 'function' ? deleteResult() : Promise.resolve(deleteResult)
      },
    }),
  }
}

function stubMotion(moves) {
  vi.stubGlobal('matchMedia', (query) => ({ matches: !moves && query.includes('reduce'), addEventListener() {}, removeEventListener() {} }))
}

beforeEach(() => {
  localStorage.clear()
  groupHistoryCache.clear()
  stubMotion(false)
  payments = PAYMENTS
  deleteResult = { error: null }
  held = null
  deleted.mockReset()
  place.state = null
  turn.turnIntoBills.mockReset().mockResolvedValue()
  turn.sayRealBills.mockReset().mockResolvedValue()
  Element.prototype.scrollIntoView = vi.fn()
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  mockFrom.mockReset().mockImplementation((table) =>
    table === 'groups'
      ? { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { id: 'group-1', name: 'Beach Trip' }, error: null }) }) }) }
      : paymentsTable()
  )
})
afterEach(() => {
  clearOutboxMemoryState()
  vi.unstubAllGlobals()
})

const renderPage = () =>
  render(
    <CurrencyProvider>
      <History />
    </CurrencyProvider>
  )
// A payment's own button. Its name starts with the words, or on the till
// roll with the day.
const row = (words) => screen.findByRole('button', { name: words })
const total = (label) => screen.getByText(label).closest('div')

describe.each(HISTORY_LOOKS)('History — %s', (look) => {
  beforeEach(() => setHistoryLook(look))

  it('lists every payment, with a sign on yours', async () => {
    renderPage()
    expect(await row(/Luca.*paid you.*\+€10\.00/)).toBeInTheDocument()
    expect(await row(/You.*paid Marta.*-€25\.50/)).toBeInTheDocument()
    expect((await row(/Marta.*paid Luca/)).textContent).toMatch(/[^+-]€15\.00$/)
    expect(total('You received')).toHaveTextContent('€10.00')
    expect(total('You paid')).toHaveTextContent('€25.50')
  })

  it('opens a payment to say who recorded it, one at a time', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const luca = await row(/Luca.*paid you/)
    expect(luca).toHaveAttribute('aria-expanded', 'false')
    await user.click(luca)
    expect(luca).toHaveAttribute('aria-expanded', 'true')
    expect(within(luca.parentElement).getByText(/^Recorded by Luca, .* at /)).toBeInTheDocument()

    const mine = await row(/You.*paid Marta/)
    await user.click(mine)
    expect(luca).toHaveAttribute('aria-expanded', 'false')
    expect(within(mine.parentElement).getByText(/^Recorded by you, /)).toBeInTheDocument()
  })

  it('opens on a bill just turned into a payment, however far back, and can turn it back', async () => {
    const was = { id: 'b9', title: 'Debt', turned_by: 'user-me', turned_at: new Date().toISOString() }
    payments = [...Array.from({ length: 25 }, (_, i) => pay(`n${i}`, 'marta', 'luca', '1.00', '2025-12-20')), { ...pay('old', 'me', 'luca', '14.60', '2024-11-18'), turned_bills: was }]
    place.state = { open: 'old' }
    turn.turnIntoBills.mockImplementation(async () => {
      payments = payments.filter((p) => p.id !== 'old')
    })
    const user = userEvent.setup({ delay: null })
    renderPage()
    const debt = await row(/You.*paid Luca.*-€14\.60/)
    expect(debt).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1))
    const line = within(debt.parentElement)
    expect(line.getByText('Was a bill called “Debt”. You turned it into a payment today.')).toBeInTheDocument()
    expect(line.queryByRole('button', { name: 'Undo' })).toBeNull()

    await user.click(line.getByRole('button', { name: 'Turn back into a bill' }))
    await waitFor(() => expect(debt).not.toBeInTheDocument())
    expect(turn.turnIntoBills).toHaveBeenCalledWith('group-1', ['old'])
    expect(turn.sayRealBills).toHaveBeenCalledWith('group-1', ['b9'])
    expect(deleted).not.toHaveBeenCalled()
  })

  it('keeps the payment when it can’t be turned back', async () => {
    payments = [{ ...PAYMENTS[1], turned_bills: { id: 'b9', title: 'Debt', turned_by: null, turned_at: '2025-12-15T10:00:00Z' } }]
    turn.turnIntoBills.mockRejectedValue(new Error('Group not found'))
    const user = userEvent.setup({ delay: null })
    renderPage()
    await user.click(await row(/You.*paid Marta/))
    expect(screen.getByText(/Somebody turned it into a payment on .*2025/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Turn back into a bill' }))
    expect(await screen.findByText(/Couldn't turn it back/)).toBeInTheDocument()
    expect(await row(/You.*paid Marta/)).toBeInTheDocument()
  })

  it('asks before undoing, and takes the payment off the totals', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const luca = await row(/Luca.*paid you/)
    await user.click(luca)
    await user.click(within(luca.parentElement).getByRole('button', { name: 'Undo' }))
    const dialog = screen.getByRole('dialog', { name: 'Undo this payment?' })
    expect(dialog).toHaveTextContent('Luca paid you €10.00')
    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }))
    expect(deleted).not.toHaveBeenCalled()

    await user.click(within(luca.parentElement).getByRole('button', { name: 'Undo' }))
    await user.click(screen.getByRole('button', { name: 'Undo payment' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /Luca.*paid you/ })).toBeNull())
    expect(deleted).toHaveBeenCalledExactlyOnceWith('p1')
    expect(total('You received')).toHaveTextContent('€0.00')
  })

  it('keeps the payment when undoing fails', async () => {
    deleteResult = { error: { message: 'not allowed' } }
    const user = userEvent.setup({ delay: null })
    renderPage()
    const luca = await row(/Luca.*paid you/)
    await user.click(luca)
    await user.click(within(luca.parentElement).getByRole('button', { name: 'Undo' }))
    await user.click(screen.getByRole('button', { name: 'Undo payment' }))
    expect(await screen.findByText('not allowed')).toBeInTheDocument()
    expect(await row(/Luca.*paid you/)).toBeInTheDocument()

    // A refresh doesn't take the message away, and a lost connection doesn't
    // leave the page without Undo.
    const asked = mockFrom.mock.calls.length
    act(() => live.payments())
    await waitFor(() => expect(mockFrom.mock.calls.length).toBeGreaterThan(asked), { timeout: 3000 })
    await act(async () => {})
    expect(screen.getByText('not allowed')).toBeInTheDocument()
    deleteResult = () => Promise.reject(new TypeError('Failed to fetch'))
    await user.click(within(luca.parentElement).getByRole('button', { name: 'Undo' }))
    await user.click(screen.getByRole('button', { name: 'Undo payment' }))
    expect(await screen.findByText(/^Couldn't reach the server/)).toBeInTheDocument()
    expect(within(luca.parentElement).getByRole('button', { name: 'Undo' })).toBeInTheDocument()
  })

  it('never brings an undone payment back from an older answer, nor closes another you opened', async () => {
    stubMotion(true)
    const user = userEvent.setup({ delay: null })
    renderPage()
    const luca = await row(/Luca.*paid you/)
    await user.click(luca)
    // A live change asks for the list, and is slow to be answered.
    let answer
    held = new Promise((resolve) => (answer = resolve))
    const asked = mockFrom.mock.calls.length
    act(() => live.payments())
    await waitFor(() => expect(mockFrom.mock.calls.length).toBeGreaterThan(asked), { timeout: 3000 })
    await user.click(within(luca.parentElement).getByRole('button', { name: 'Undo' }))
    await user.click(screen.getByRole('button', { name: 'Undo payment' }))
    const mine = await row(/You.*paid Marta/)
    await user.click(mine)
    await waitFor(() => expect(luca.isConnected).toBe(false), { timeout: 2500 })
    expect(mine).toHaveAttribute('aria-expanded', 'true')
    await act(async () => answer())
    expect(screen.queryByRole('button', { name: /Luca.*paid you/ })).toBeNull()
  })

  it('stops counting an undone payment at once, while it’s still leaving', async () => {
    stubMotion(true)
    const user = userEvent.setup({ delay: null })
    renderPage()
    const luca = await row(/Luca.*paid you/)
    await user.click(luca)
    await user.click(within(luca.parentElement).getByRole('button', { name: 'Undo' }))
    await user.click(screen.getByRole('button', { name: 'Undo payment' }))
    await waitFor(() => expect(within(total('You received')).getByText('€0.00')).toBeInTheDocument())
    expect(luca.isConnected).toBe(true)
    // Nothing kept for offline still has it.
    expect(groupHistoryCache.get('group-1').payments.map((p) => p.id)).toEqual(['p2', 'p3'])
    await waitFor(() => expect(luca.isConnected).toBe(false), { timeout: 2500 })
  })

  it('shows twenty or so, by whole months, then the earlier ones', async () => {
    payments = Array.from({ length: 30 }, (_, i) => pay(`n${i}`, 'luca', 'me', '1.00', `2025-${String(12 - Math.floor(i / 6)).padStart(2, '0')}-10`))
    const user = userEvent.setup({ delay: null })
    const { container } = renderPage()
    // Not by role: thirty rows of them are slow to look up.
    const rows = () => container.querySelectorAll('.history-row')
    await waitFor(() => expect(rows()).toHaveLength(24))
    // The totals are of everything all the same.
    expect(total('You received')).toHaveTextContent('€30.00')
    await user.click(screen.getByRole('button', { name: /earlier payments$/ }))
    expect(rows()).toHaveLength(30)
    expect(screen.queryByRole('button', { name: /earlier payments$/ })).toBeNull()
  })

  it('lets one undo finish before the next', async () => {
    let answer
    const user = userEvent.setup({ delay: null })
    renderPage()
    const luca = await row(/Luca.*paid you/)
    deleteResult = new Promise((resolve) => (answer = resolve))
    await user.click(luca)
    await user.click(within(luca.parentElement).getByRole('button', { name: 'Undo' }))
    await user.click(screen.getByRole('button', { name: 'Undo payment' }))
    const mine = await row(/You.*paid Marta/)
    await user.click(mine)
    expect(within(mine.parentElement).queryByRole('button', { name: 'Undo' })).toBeNull()

    payments = payments.filter((p) => p.id !== 'p1')
    answer({ error: null })
    await waitFor(() => expect(luca.isConnected).toBe(false))
    expect(await screen.findByRole('heading', { name: 'History' })).toBeInTheDocument()
    await user.click(await row(/You.*paid Marta/))
    expect(within(mine.parentElement).getByRole('button', { name: 'Undo' })).toBeInTheDocument()
  })

  it('lists payments saved offline on top, out of the totals', async () => {
    vi.stubGlobal('indexedDB', createFakeIndexedDb())
    setActiveOfflineUser('user-me')
    clearOutboxMemoryState()
    await enqueuePaymentDraft({ userId: 'user-me', groupId: 'group-1', fromMember: 'luca', toMember: 'marta', amount: 50 })
    renderPage()
    expect(await screen.findByText('Offline drafts (1)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Discard' })).toBeInTheDocument()
    await row(/Luca.*paid you/)
    expect(total('You received')).toHaveTextContent('€10.00')
  })

  it('has a way to settle up when there are none', async () => {
    payments = []
    renderPage()
    expect(await screen.findByText('No payments yet')).toBeInTheDocument()
    expect(screen.queryByText('You received')).toBeNull()
  })
})

describe('History — by month, with one person', () => {
  it('keeps only the payments with them, and adds those up', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const luca = await row(/Luca.*paid you/)
    const mine = await row(/You.*paid Marta/)
    const faces = screen.getByRole('group', { name: 'Whose payments' })
    // Somebody who left and never paid anything isn't there.
    expect(within(faces).getAllByRole('button').map((b) => b.textContent)).toEqual(['AllAll', 'LLuca', 'MMarta'])

    await user.click(within(faces).getByRole('button', { name: 'Marta' }))
    expect(luca.closest('li')).toHaveAttribute('inert')
    expect(mine.closest('li')).not.toHaveAttribute('inert')
    expect(total('You received')).toHaveTextContent('€0.00')
    expect(total('You paid')).toHaveTextContent('€25.50')
    expect(screen.getByText(/^With Marta, since/)).toBeInTheDocument()

    await user.click(within(faces).getByRole('button', { name: 'All' }))
    expect(luca.closest('li')).not.toHaveAttribute('inert')
  })

  it('says so when there are none with them', async () => {
    payments = [PAYMENTS[0]]
    const user = userEvent.setup({ delay: null })
    renderPage()
    await row(/Luca.*paid you/)
    await user.click(screen.getByRole('button', { name: 'Marta' }))
    expect(screen.getByText('No payments with Marta yet.')).toBeInTheDocument()
  })

  it('goes back to everyone when the person picked has no payments left and has gone', async () => {
    mockFetchAllGroupMembers.mockResolvedValue([MEMBERS[0], MEMBERS[1], MEMBERS[3]])
    payments = [PAYMENTS[0], pay('p9', 'gone', 'me', '5.00', '2025-11-01')]
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dave = await row(/Dave.*paid you/)
    await user.click(screen.getByRole('button', { name: 'Dave' }))
    await user.click(dave)
    await user.click(within(dave.parentElement).getByRole('button', { name: 'Undo' }))
    await user.click(screen.getByRole('button', { name: 'Undo payment' }))
    await waitFor(() => expect(dave.isConnected).toBe(false))
    expect(screen.getByText(/^With everyone/)).toBeInTheDocument()
    expect((await row(/Luca.*paid you/)).closest('li')).not.toHaveAttribute('inert')
  })

  it('has no faces with only one other person', async () => {
    mockFetchAllGroupMembers.mockResolvedValue(MEMBERS.slice(0, 2))
    payments = [PAYMENTS[0]]
    renderPage()
    await row(/Luca.*paid you/)
    expect(screen.queryByRole('group', { name: 'Whose payments' })).toBeNull()
  })
})
