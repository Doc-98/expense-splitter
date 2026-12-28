import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecordPayment from './RecordPayment'
import { setGroupViewPreferences } from '../lib/groupViewPreferences'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { InkContext } from '../context/InkContext'
import { clearAllLruCaches } from '../lib/lruCache'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { readOutboxEntries, setActiveOfflineUser } from '../lib/offlineDb'
import { clearOutboxMemoryState } from '../lib/offlineOutbox'

const { mockFrom, mockRpc, mockFetchAllGroupMembers, mockNavigate } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
  mockNavigate: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom, rpc: mockRpc } }))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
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

const MEMBERS = [
  { id: 'member-alice', name: 'Alice', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-bob', name: 'Bob', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-carol', name: 'Carol', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-dave', name: 'Dave', avatarIcon: null, isGuest: false, active: false },
]

async function fillAndSubmitPayment(user, { from = 'member-alice', to = 'member-bob', amount = '18.20' } = {}) {
  const fromSelect = await screen.findByLabelText(/who paid/i)
  await within(fromSelect).findByRole('option', { name: 'Alice' })
  const toSelect = screen.getByLabelText(/paid to|who received it/i)
  const amountInput = screen.getByLabelText(/amount/i)

  await user.selectOptions(fromSelect, from)
  await user.selectOptions(toSelect, to)
  await user.clear(amountInput)
  await user.type(amountInput, amount)
  await user.click(screen.getByRole('button', { name: /record payment|save/i }))
}

beforeEach(() => {
  groupsSelectResult = { data: { id: 'group-1', name: 'Beach Trip', currency_code: 'EUR' }, error: null }
  paymentsInsertResult = { error: null }
  mockFrom.mockReset().mockImplementation((table) => (table === 'groups' ? groupsTable() : paymentsTable()))
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  mockNavigate.mockReset()
  spill.mockReset().mockImplementation(({ onCovered }) => onCovered())
  mockRpc.mockReset().mockResolvedValue({ data: [], error: null })
  localStorage.clear()
  setGroupViewPreferences({ paymentFormLayout: 'dropdowns' })
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

afterEach(() => {
  clearAllLruCaches()
  clearOutboxMemoryState()
  setActiveOfflineUser(null)
  delete window.matchMedia
  vi.restoreAllMocks()
})

describe('RecordPayment ink and history (black-box)', () => {
  it('spills ink with who paid whom and amount, then replaces the form with the group page and notice', async () => {
    const user = userEvent.setup()
    renderPage()
    await fillAndSubmitPayment(user, { from: 'member-alice', to: 'member-bob', amount: '18.20' })

    await waitFor(() => expect(spill).toHaveBeenCalledTimes(1))
    const call = spill.mock.calls[0][0]
    expect(call.title).toBe('Alice paid Bob')
    expect(call.amount).toMatch(/18[.,]20/)
    expect(typeof call.onCovered).toBe('function')

    expect(mockNavigate).toHaveBeenCalledWith(
      '/groups/group-1',
      expect.objectContaining({
        replace: true,
        state: expect.objectContaining({
          notice: expect.stringMatching(/Payment recorded\.\s+Alice paid Bob\s+.*18[.,]20\./),
        }),
      })
    )
  })

  it('prevents submitting twice while the ink is spreading', async () => {
    const user = userEvent.setup()
    let insertCount = 0
    mockFrom.mockImplementation((table) => {
      if (table === 'groups') return groupsTable()
      return {
        insert: () => {
          insertCount++
          return Promise.resolve(paymentsInsertResult)
        },
      }
    })
    // Hold ink open without calling onCovered
    spill.mockImplementation(() => {})

    renderPage()
    await fillAndSubmitPayment(user)
    await waitFor(() => expect(spill).toHaveBeenCalledTimes(1))

    const submitBtn = screen.getByRole('button', { name: /recording|record payment|save|saving/i })
    expect(submitBtn).toBeDisabled()
    fireEvent.submit(submitBtn.closest('form'))
    await user.click(submitBtn)
    expect(insertCount).toBe(1)
    expect(spill).toHaveBeenCalledTimes(1)
  })

  it('does not navigate after unmount/going back while ink is still spreading', async () => {
    const user = userEvent.setup()
    let capturedOnCovered
    spill.mockImplementation(({ onCovered }) => {
      capturedOnCovered = onCovered
    })

    const { unmount } = renderPage()
    await fillAndSubmitPayment(user)
    await waitFor(() => expect(spill).toHaveBeenCalledTimes(1))

    // User presses back / leaves page before ink finishes covering
    unmount()
    act(() => {
      capturedOnCovered()
    })
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('shows an error without ink on failed save and allows retrying', async () => {
    const user = userEvent.setup()
    paymentsInsertResult = { error: { message: 'Database write failed' } }
    renderPage()
    await fillAndSubmitPayment(user)

    await screen.findByText(/Database write failed/i)
    expect(spill).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()

    // Retry succeeds
    paymentsInsertResult = { error: null }
    await user.click(screen.getByRole('button', { name: /record payment|save/i }))
    await waitFor(() => expect(spill).toHaveBeenCalledTimes(1))
    expect(mockNavigate).toHaveBeenCalledWith(
      '/groups/group-1',
      expect.objectContaining({ replace: true })
    )
  })

  it('includes "Saved offline" in the ink caption when saving a payment offline', async () => {
    vi.stubGlobal('indexedDB', createFakeIndexedDb())
    setActiveOfflineUser('user-me')

    try {
      const user = userEvent.setup()
      renderPage()
      const fromSelect = await screen.findByLabelText(/who paid/i)
      await within(fromSelect).findByRole('option', { name: 'Alice' })
      const toSelect = screen.getByLabelText(/paid to|who received it/i)
      const amountInput = screen.getByLabelText(/amount/i)

      await user.selectOptions(fromSelect, 'member-alice')
      await user.selectOptions(toSelect, 'member-bob')
      await user.clear(amountInput)
      await user.type(amountInput, '18.20')

      // Drop connection right before tapping save
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      act(() => {
        window.dispatchEvent(new Event('offline'))
      })
      await user.click(screen.getByRole('button', { name: /save payment draft|record payment|save/i }))

      await waitFor(() => expect(spill).toHaveBeenCalledTimes(1))
      const call = spill.mock.calls[0][0]
      expect(call.caption).toMatch(/Saved offline/i)

      const entries = await readOutboxEntries('user-me')
      expect(entries).toHaveLength(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('skips ink and navigates directly to the group page with reduced motion', async () => {
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))

    const user = userEvent.setup()
    renderPage()
    await fillAndSubmitPayment(user)

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(
        '/groups/group-1',
        expect.objectContaining({ replace: true })
      )
    )
    expect(spill).not.toHaveBeenCalled()
  })
})
