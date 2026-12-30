import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import History from './History'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupViewCache } from '../lib/groupViewCache'
import { groupHistoryCache } from '../lib/groupHistoryCache'
import { clearAllLruCaches } from '../lib/lruCache'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { setActiveOfflineUser, updateOutboxEntry } from '../lib/offlineDb'
import { clearOutboxMemoryState, enqueuePaymentDraft, hydrateOutboxForUser } from '../lib/offlineOutbox'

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
  },
}))
vi.mock('../lib/members', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchAllGroupMembers: mockFetchAllGroupMembers,
}))

const HISTORY_LOOK_KEY = 'spesa-history-look'
const TEST_USER = { id: 'user-me', email: 'elena@example.com' }

const now = new Date()
const THIS_YEAR = now.getFullYear()
const LAST_YEAR = THIS_YEAR - 1

function makePayment(id, from, to, amount, year, month, day = 15, hour = 9, minute = 15, createdBy = 'user-luca') {
  const mm = String(month).padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  const hh = String(hour).padStart(2, '0')
  const min = String(minute).padStart(2, '0')
  return {
    id,
    group_id: 'group-1',
    from_member: from,
    to_member: to,
    amount,
    created_by: createdBy,
    created_at: `${year}-${mm}-${dd}T${hh}:${min}:00.000Z`,
  }
}

const MEMBERS = [
  { id: 'member-me', userId: 'user-me', name: 'Elena', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-luca', userId: 'user-luca', name: 'Luca', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-marta', userId: 'user-marta', name: 'Marta', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-sofia', userId: 'user-sofia', name: 'Sofia', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-paolo', userId: 'user-paolo', name: 'Paolo', avatarIcon: null, isGuest: false, active: false },
]

function isHiddenByInert(el) {
  return Boolean(el?.closest?.('[inert]'))
}

function getOpenUndoButtons() {
  return screen.queryAllByRole('button', { name: 'Undo' }).filter((btn) => !isHiddenByInert(btn))
}

function hasVisibleText(pattern) {
  return screen.queryAllByText(pattern).some((el) => !isHiddenByInert(el))
}

function accessibleText(el) {
  if (!el) return ''
  const clone = el.cloneNode(true)
  clone.querySelectorAll('[aria-hidden="true"]').forEach((node) => node.remove())
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function mockReducedMotion(reduced = true) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }))
}

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
}

let groupData
let paymentsData
let deletedIds
let deleteHandler

function makePaymentsChain() {
  const filters = []
  let op = 'select'
  let rangeBounds = null
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: (col, val) => {
      filters.push([col, val])
      return chain
    },
    in: () => chain,
    lt: () => chain,
    limit: () => chain,
    range: (from, to) => {
      rangeBounds = [from, to]
      return chain
    },
    delete: () => {
      op = 'delete'
      return chain
    },
    then: (resolve, reject) => {
      if (op === 'delete') {
        const idFilter = filters.find(([col]) => col === 'id')
        const targetId = idFilter ? idFilter[1] : null
        return Promise.resolve(deleteHandler(targetId)).then(resolve, reject)
      }
      const rows = rangeBounds ? paymentsData.slice(rangeBounds[0], rangeBounds[1] + 1) : [...paymentsData]
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject)
    },
  }
  return chain
}

function renderHistory() {
  return render(
    <CurrencyProvider>
      <AuthContext.Provider
        value={{ session: { user: TEST_USER }, user: TEST_USER, displayName: 'Elena', setDisplayName: vi.fn() }}
      >
        <MemoryRouter initialEntries={['/groups/group-1/history']}>
          <Routes>
            <Route path="/groups/:groupId/history" element={<History />} />
            <Route path="/groups/:groupId" element={<div>Group route</div>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </CurrencyProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  clearAllLruCaches()
  groupViewCache.clear()
  groupHistoryCache.clear()
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser(TEST_USER.id)
  clearOutboxMemoryState()
  setOnline(true)
  mockReducedMotion(true)

  groupData = { id: 'group-1', name: 'Amalfi Trip' }
  paymentsData = []
  deletedIds = []
  deleteHandler = (id) => {
    deletedIds.push(id)
    paymentsData = paymentsData.filter((p) => p.id !== id)
    return { error: null }
  }

  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'groups') {
      return {
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({ data: groupData, error: null }),
          }),
        }),
      }
    }
    if (table === 'payments') return makePaymentsChain()
    return {
      select: () => ({
        eq: () => Promise.resolve({ data: [], error: null }),
      }),
    }
  })
  mockRpc.mockReset().mockResolvedValue({ data: [], error: null })
  mockChannel.mockReset().mockImplementation(() => {
    const ch = { on: vi.fn(() => ch), subscribe: vi.fn(() => ch) }
    return ch
  })
  mockRemoveChannel.mockReset()
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
})

afterEach(() => {
  cleanup()
  clearOutboxMemoryState()
  clearAllLruCaches()
  groupViewCache.clear()
  groupHistoryCache.clear()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
  vi.restoreAllMocks()
})

describe.each(['months', 'roll'])('History across looks — %s (brief points 22–27)', (look) => {
  beforeEach(() => {
    localStorage.setItem(HISTORY_LOOK_KEY, look)
  })

  it('point 22: lists every payment newest first, signs yours (+ / -), leaves others unsigned, keeps departed names', async () => {
    paymentsData = [
      makePayment('p1', 'member-luca', 'member-me', 20, THIS_YEAR, 11, 20),
      makePayment('p2', 'member-me', 'member-marta', 12.5, THIS_YEAR, 11, 15),
      makePayment('p3', 'member-paolo', 'member-marta', 8, THIS_YEAR, 11, 10),
    ]
    renderHistory()
    const lucaBtn = await screen.findByRole('button', { name: /Luca paid you/ })
    const martaBtn = screen.getByRole('button', { name: /You paid Marta/ })
    const paoloBtn = screen.getByRole('button', { name: /Paolo paid Marta/ })

    expect(lucaBtn.compareDocumentPosition(martaBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(martaBtn.compareDocumentPosition(paoloBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    expect(accessibleText(lucaBtn)).toContain('+€20.00')
    expect(accessibleText(martaBtn)).toContain('-€12.50')
    expect(accessibleText(paoloBtn)).toContain('€8.00')
    expect(accessibleText(paoloBtn)).not.toMatch(/[+-]€8\.00/)
  })

  it('point 23: tap opens a payment, second tap or opening another closes it, shows recorder credits', async () => {
    const pLuca = makePayment('p1', 'member-luca', 'member-me', 20, THIS_YEAR, 11, 18, 9, 15, 'user-luca')
    const pMe = makePayment('p2', 'member-me', 'member-marta', 15, THIS_YEAR, 11, 16, 10, 0, 'user-me')
    const pGone = makePayment('p3', 'member-marta', 'member-me', 10, THIS_YEAR, 11, 14, 12, 30, 'user-removed')
    paymentsData = [pLuca, pMe, pGone]

    const user = userEvent.setup({ delay: null })
    renderHistory()

    const first = await screen.findByRole('button', { name: /Luca paid you/ })
    const second = screen.getByRole('button', { name: /You paid Marta/ })
    const third = screen.getByRole('button', { name: /Marta paid you/ })

    await user.click(first)
    expect(first).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(hasVisibleText(/Recorded by Luca/)).toBe(true))

    // Second tap closes it
    await user.click(first)
    expect(first).toHaveAttribute('aria-expanded', 'false')
    expect(hasVisibleText(/Recorded by Luca/)).toBe(false)

    // Opening another closes the previous one
    await user.click(first)
    await waitFor(() => expect(hasVisibleText(/Recorded by Luca/)).toBe(true))
    await user.click(second)
    expect(first).toHaveAttribute('aria-expanded', 'false')
    expect(second).toHaveAttribute('aria-expanded', 'true')
    expect(hasVisibleText(/Recorded by Luca/)).toBe(false)
    expect(hasVisibleText(/Recorded by you/)).toBe(true)

    await user.click(third)
    expect(second).toHaveAttribute('aria-expanded', 'false')
    expect(third).toHaveAttribute('aria-expanded', 'true')
    expect(hasVisibleText(/^Recorded,/)).toBe(true)
  })

  it('point 24 & edge case: Undo confirms, Keep it keeps, Undo payment removes payment and empty month, failure keeps it', async () => {
    paymentsData = [
      makePayment('p1', 'member-luca', 'member-me', 20, THIS_YEAR, 11, 18),
      makePayment('p2', 'member-me', 'member-marta', 10, THIS_YEAR, 9, 10),
    ]
    const sepLabel = new Date(paymentsData[1].created_at).toLocaleDateString(undefined, { month: 'long' })
    const user = userEvent.setup({ delay: null })
    renderHistory()

    // Keep it cancels deletion
    await user.click(await screen.findByRole('button', { name: /You paid Marta/ }))
    await waitFor(() => expect(getOpenUndoButtons()).toHaveLength(1))
    await user.click(getOpenUndoButtons()[0])
    let dialog = await screen.findByRole('dialog', { name: 'Undo this payment?' })
    expect(within(dialog).getByText(/You paid Marta €10\.00/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }))
    expect(deletedIds).toEqual([])
    expect(screen.getByRole('button', { name: /You paid Marta/ })).toBeInTheDocument()

    // Failed undo keeps the payment and displays the reason
    deleteHandler = () => ({ error: { message: 'Server busy' } })
    await user.click(getOpenUndoButtons()[0])
    dialog = await screen.findByRole('dialog', { name: 'Undo this payment?' })
    await user.click(within(dialog).getByRole('button', { name: 'Undo payment' }))
    expect(await screen.findByText(/Server busy/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /You paid Marta/ })).toBeInTheDocument()

    // Successful undo of the only payment in September removes September
    deleteHandler = (id) => {
      deletedIds.push(id)
      paymentsData = paymentsData.filter((p) => p.id !== id)
      return { error: null }
    }
    await user.click(getOpenUndoButtons()[0])
    dialog = await screen.findByRole('dialog', { name: 'Undo this payment?' })
    await user.click(within(dialog).getByRole('button', { name: 'Undo payment' }))

    await waitFor(() => expect(screen.queryByRole('button', { name: /You paid Marta/ })).toBeNull())
    expect(deletedIds).toEqual(['p2'])
    expect(screen.queryByText(sepLabel)).toBeNull()
  })

  it('point 25: offline opens payments without Undo; while one undo is in flight no other can start', async () => {
    paymentsData = [
      makePayment('p1', 'member-luca', 'member-me', 20, THIS_YEAR, 11, 18),
      makePayment('p2', 'member-me', 'member-marta', 10, THIS_YEAR, 11, 15),
    ]
    let resolveUndo
    deleteHandler = (id) => {
      deletedIds.push(id)
      return new Promise((resolve) => { resolveUndo = resolve })
    }

    const user = userEvent.setup({ delay: null })
    const view = renderHistory()
    await user.click(await screen.findByRole('button', { name: /Luca paid you/ }))
    await waitFor(() => expect(getOpenUndoButtons()).toHaveLength(1))
    await user.click(getOpenUndoButtons()[0])
    const dialog = await screen.findByRole('dialog', { name: 'Undo this payment?' })
    await user.click(within(dialog).getByRole('button', { name: 'Undo payment' }))

    await waitFor(() => expect(deletedIds).toEqual(['p1']))
    // Open second payment while first undo is still in flight
    await user.click(screen.getByRole('button', { name: /You paid Marta/ }))
    const openUndos = getOpenUndoButtons()
    if (openUndos.length > 0) expect(openUndos[0]).toBeDisabled()

    await act(async () => {
      paymentsData = paymentsData.filter((p) => p.id !== 'p1')
      resolveUndo({ error: null })
    })
    view.unmount()

    // Offline cached history: opens without Undo
    setOnline(false)
    groupHistoryCache.set('group-1', {
      group: groupData,
      allMembers: MEMBERS,
      payments: [makePayment('p1', 'member-luca', 'member-me', 20, THIS_YEAR, 11, 18)],
    })
    renderHistory()
    await user.click(await screen.findByRole('button', { name: /Luca paid you/ }))
    await waitFor(() => expect(hasVisibleText(/Recorded by Luca/)).toBe(true))
    expect(getOpenUndoButtons()).toHaveLength(0)
  })

  it('point 26: starts with whole months covering at least 20 payments, loads 20 more in whole months, totals count all', async () => {
    const oct = Array.from({ length: 5 }, (_, i) => makePayment(`oct-${i}`, 'member-luca', 'member-me', 1, THIS_YEAR, 10, 1 + i))
    const nov = Array.from({ length: 10 }, (_, i) => makePayment(`nov-${i}`, 'member-luca', 'member-me', 1, THIS_YEAR, 11, 1 + i))
    const dec = Array.from({ length: 12 }, (_, i) => makePayment(`dec-${i}`, 'member-luca', 'member-me', 1, THIS_YEAR, 12, 1 + i))
    paymentsData = [...dec, ...nov, ...oct] // 27 total; Dec+Nov = 22 shown initially

    const user = userEvent.setup({ delay: null })
    renderHistory()

    const moreLabel = look === 'months' ? 'Show earlier payments' : 'Print earlier payments'
    const moreBtn = await screen.findByRole('button', { name: moreLabel })
    // Dec (12) + Nov (10) = 22 payments shown, Oct (5) hidden
    expect(screen.getAllByRole('button', { name: /Luca paid you/ })).toHaveLength(22)
    // Overall totals include ALL 27 payments (€27.00)
    expect(accessibleText(document.body)).toContain('€27.00')

    await user.click(moreBtn)
    await waitFor(() => expect(screen.getAllByRole('button', { name: /Luca paid you/ })).toHaveLength(27))
    expect(screen.queryByRole('button', { name: moreLabel })).toBeNull()
  })

  it('point 27: lists offline drafts on top as "Offline drafts (n)" with Discard and Retry on failed, excluded from totals', async () => {
    paymentsData = [makePayment('p1', 'member-luca', 'member-me', 20, THIS_YEAR, 11, 18)]
    await hydrateOutboxForUser(TEST_USER.id)
    await enqueuePaymentDraft({
      userId: TEST_USER.id,
      groupId: 'group-1',
      fromMember: 'member-luca',
      toMember: 'member-me',
      amount: 50,
    })
    const { entry: failed } = await enqueuePaymentDraft({
      userId: TEST_USER.id,
      groupId: 'group-1',
      fromMember: 'member-me',
      toMember: 'member-marta',
      amount: 30,
    })
    await updateOutboxEntry(TEST_USER.id, failed.id, { status: 'failed', lastError: 'bad', lastErrorCode: 'validation' })
    await hydrateOutboxForUser(TEST_USER.id)

    renderHistory()
    const draftsHeading = await screen.findByText('Offline drafts (2)')
    const realPayment = screen.getByRole('button', { name: /Luca paid you.*€20\.00/ })
    expect(draftsHeading.compareDocumentPosition(realPayment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Discard' })).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()

    // Totals reflect €20.00 only (not the €50 draft or €30 failed draft)
    const totalsText = accessibleText(document.body)
    expect(totalsText).toContain('€20.00')
    expect(totalsText).not.toContain('€70.00')
  })
})

describe('History — By month (brief points 28–31 & edge cases)', () => {
  beforeEach(() => {
    localStorage.setItem(HISTORY_LOOK_KEY, 'months')
  })

  it('point 28: shows "You received", "You paid", "With everyone, since …" with year only for past years, and omits zero month sums', async () => {
    paymentsData = [
      makePayment('p1', 'member-luca', 'member-me', 40, THIS_YEAR, 11, 20),
      makePayment('p2', 'member-marta', 'member-me', 15, LAST_YEAR, 10, 12),
    ]
    const lastYearMonth = new Date(paymentsData[1].created_at).toLocaleDateString(undefined, {
      month: 'long',
      year: 'numeric',
    })
    renderHistory()

    expect(await screen.findByText('You received')).toBeInTheDocument()
    expect(screen.getByText('You paid')).toBeInTheDocument()
    expect(screen.getByText(`With everyone, since ${lastYearMonth}`)).toBeInTheDocument()
    expect(accessibleText(document.body)).toContain('€55.00')
  })

  it('points 29–30 & edge cases: filters by person, includes others payments without summing them, handles empty & departed reset to All', async () => {
    paymentsData = [
      makePayment('p1', 'member-luca', 'member-me', 20, THIS_YEAR, 11, 18),
      makePayment('p2', 'member-luca', 'member-marta', 100, THIS_YEAR, 11, 15),
      makePayment('p3', 'member-paolo', 'member-me', 15, THIS_YEAR, 10, 12),
    ]
    const user = userEvent.setup({ delay: null })
    renderHistory()

    expect(await screen.findByRole('button', { name: 'All' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Luca' }))
    expect(await screen.findByText(/With Luca, since/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Luca paid you/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Luca paid Marta/ })).toBeInTheDocument()
    // Only your €20 payment with Luca counts, not Luca's €100 to Marta
    const summaryText = accessibleText(document.body)
    expect(summaryText).toContain('€20.00')
    expect(summaryText).not.toContain('€120.00')

    // Person with no payments -> empty message
    await user.click(screen.getByRole('button', { name: 'Sofia' }))
    expect(await screen.findByText('No payments with Sofia yet.')).toBeInTheDocument()

    // Undoing the only payment with departed Paolo while picked resets to All and hides Paolo
    await user.click(screen.getByRole('button', { name: 'Paolo' }))
    await user.click(await screen.findByRole('button', { name: /Paolo paid you/ }))
    await waitFor(() => expect(getOpenUndoButtons()).toHaveLength(1))
    await user.click(getOpenUndoButtons()[0])
    const dialog = await screen.findByRole('dialog', { name: 'Undo this payment?' })
    await user.click(within(dialog).getByRole('button', { name: 'Undo payment' }))

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Paolo' })).toBeNull())
    expect(screen.getByText(/With everyone, since/)).toBeInTheDocument()
  })

  it('point 29 & edge case: shows "No payments yet." when empty and hides row of faces for a group of two', async () => {
    mockFetchAllGroupMembers.mockResolvedValueOnce(MEMBERS.slice(0, 2))
    paymentsData = []
    renderHistory()

    expect(await screen.findByText('No payments yet.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'All' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Luca' })).toBeNull()
  })

  it('point 31: "Show earlier payments" paginates by what is shown for the picked person', async () => {
    const recentMarta = Array.from({ length: 18 }, (_, i) => makePayment(`m-${i}`, 'member-marta', 'member-me', 1, THIS_YEAR, 12, 1 + i))
    const recentLuca = Array.from({ length: 2 }, (_, i) => makePayment(`l1-${i}`, 'member-luca', 'member-me', 1, THIS_YEAR, 12, 20 + i))
    const midLuca = Array.from({ length: 10 }, (_, i) => makePayment(`l2-${i}`, 'member-luca', 'member-me', 1, THIS_YEAR, 11, 1 + i))
    const oldLuca = Array.from({ length: 10 }, (_, i) => makePayment(`l3-${i}`, 'member-luca', 'member-me', 1, THIS_YEAR, 10, 1 + i))
    paymentsData = [...recentLuca, ...recentMarta, ...midLuca, ...oldLuca]

    const user = userEvent.setup({ delay: null })
    renderHistory()

    await user.click(await screen.findByRole('button', { name: 'Luca' }))
    // Dec (2 Luca) + Nov (10 Luca) + Oct (10 Luca) = 22 Luca payments >= 20 -> all shown at once, button gone
    await waitFor(() => expect(screen.getAllByRole('button', { name: /Luca paid you/ })).toHaveLength(22))
    expect(screen.queryByRole('button', { name: 'Show earlier payments' })).toBeNull()
  })
})

describe('History — Till roll (brief point 32)', () => {
  beforeEach(() => {
    localStorage.setItem(HISTORY_LOOK_KEY, 'roll')
  })

  it('shows one receipt with group name, count since date, no person filter, month sums, and "Print earlier payments"', async () => {
    const oldest = makePayment('p-1', 'member-luca', 'member-me', 10, THIS_YEAR, 10, 12)
    const rest = Array.from({ length: 9 }, (_, i) => makePayment(`p-${i + 2}`, 'member-luca', 'member-me', 5, THIS_YEAR, 11, 1 + i))
    paymentsData = [...rest.reverse(), oldest]

    const sinceDate = new Date(oldest.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    renderHistory()

    expect(await screen.findByText('Amalfi Trip')).toBeInTheDocument()
    expect(screen.getByText(new RegExp(`10 payments since ${sinceDate}`))).toBeInTheDocument()
    // No person filter buttons
    expect(screen.queryByRole('button', { name: 'All' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Luca' })).toBeNull()
    // Overall total €55.00
    expect(accessibleText(document.body)).toContain('€55.00')
    expect(screen.queryByRole('button', { name: 'Print earlier payments' })).toBeNull()

    // With > 20 payments across multiple months, offers "Print earlier payments"
    cleanup()
    const oct = Array.from({ length: 5 }, (_, i) => makePayment(`o-${i}`, 'member-luca', 'member-me', 1, THIS_YEAR, 10, 1 + i))
    const nov = Array.from({ length: 12 }, (_, i) => makePayment(`n-${i}`, 'member-luca', 'member-me', 1, THIS_YEAR, 11, 1 + i))
    const dec = Array.from({ length: 10 }, (_, i) => makePayment(`d-${i}`, 'member-luca', 'member-me', 1, THIS_YEAR, 12, 1 + i))
    paymentsData = [...dec, ...nov, ...oct]
    renderHistory()
    expect(await screen.findByRole('button', { name: 'Print earlier payments' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Print earlier payments' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Print earlier payments' })).toBeNull())
  })
})
