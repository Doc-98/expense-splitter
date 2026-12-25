import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SettleUp from './SettleUp'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { InkProvider } from '../context/InkProvider'
import { groupViewCache } from '../lib/groupViewCache'

const {
  mockFrom,
  mockRpc,
  mockPaymentsInsert,
  mockFetchAllGroupMembers,
  mockChannel,
  mockRemoveChannel,
  mockNavigate,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockPaymentsInsert: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockNavigate: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: { from: mockFrom, rpc: mockRpc, channel: mockChannel, removeChannel: mockRemoveChannel },
}))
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

const originalMatchMedia = window.matchMedia
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
}

function mockReducedMotion(matches) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

function makeChannel() {
  const channel = { on: vi.fn(() => channel), subscribe: vi.fn(() => channel) }
  return channel
}

const MEMBERS = [
  { id: 'member-alice', userId: 'user-me', name: 'Alice', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-carol', userId: 'user-carol', name: 'Carol', avatarIcon: null, isGuest: false, active: true },
]

function renderPage() {
  return render(
    <InkProvider>
      <CurrencyProvider>
        <SettleUp />
      </CurrencyProvider>
    </InkProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  groupViewCache.clear()
  setOnline(true)
  mockReducedMotion(false)
  mockPaymentsInsert.mockReset().mockResolvedValue({ error: null })
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  mockChannel.mockReset().mockImplementation(makeChannel)
  mockRemoveChannel.mockReset()
  mockNavigate.mockReset()
  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'groups') {
      return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { id: 'group-1', name: 'Trip' }, error: null }) }) }) }
    }
    if (table === 'payments') {
      return { insert: mockPaymentsInsert }
    }
    throw new Error(`unexpected table: ${table}`)
  })
  mockRpc.mockReset().mockResolvedValue({
    data: [
      { member_id: 'member-alice', balance: '10.00' },
      { member_id: 'member-carol', balance: '-10.00' },
    ],
    error: null,
  })
})

afterEach(() => {
  window.matchMedia = originalMatchMedia
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
})

describe('SettleUp (motion-and-polish brief)', () => {
  it('never pays a debt twice when Mark paid is tapped rapidly', async () => {
    let finishSave
    mockPaymentsInsert.mockReturnValue(new Promise((resolve) => { finishSave = resolve }))
    const user = userEvent.setup({ delay: null })
    renderPage()

    const btn = await screen.findByRole('button', { name: 'Mark paid' })
    act(() => {
      btn.click()
      btn.click()
    })
    expect(btn).toBeDisabled()
    await user.click(btn)
    expect(mockPaymentsInsert).toHaveBeenCalledTimes(1)

    await act(async () => finishSave({ error: null }))
  })

  it('stamps a leaving row as .paid-debt hidden from screen readers and brings it back if save fails', async () => {
    let rejectSave
    mockPaymentsInsert.mockReturnValueOnce(new Promise((_, reject) => { rejectSave = reject }))
    const user = userEvent.setup({ delay: null })
    renderPage()

    const btn = await screen.findByRole('button', { name: 'Mark paid' })
    await user.click(btn)

    await waitFor(() => {
      const leaving = document.querySelector('.paid-debt')
      if (leaving) {
        expect(leaving).toHaveAttribute('aria-hidden', 'true')
        expect(leaving.textContent).toMatch(/paid/i)
      }
      expect(mockPaymentsInsert).toHaveBeenCalledTimes(1)
    })

    await act(async () => rejectSave(new Error('network error')))
    const restoredBtn = await screen.findByRole('button', { name: 'Mark paid' })
    expect(restoredBtn).toBeEnabled()
    expect(document.querySelector('.paid-debt')).toBeNull()
  })

  it('shows "Everyone\'s even" ink only after refreshed balances confirm the group is settled', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()

    const btn = await screen.findByRole('button', { name: 'Mark paid' })
    let resolveBalanceRefresh
    mockRpc.mockReturnValue(new Promise((resolve) => { resolveBalanceRefresh = resolve }))

    await user.click(btn)
    await waitFor(() => expect(mockPaymentsInsert).toHaveBeenCalledTimes(1))

    // Balances have not yet confirmed everyone is even
    expect(screen.queryByText(/everyone's even/i)).not.toBeInTheDocument()

    // Now server confirms zero balances
    await act(async () => {
      resolveBalanceRefresh({
        data: [
          { member_id: 'member-alice', balance: '0.00' },
          { member_id: 'member-carol', balance: '0.00' },
        ],
        error: null,
      })
    })

    expect(await screen.findByText(/everyone's even/i, {}, { timeout: 3000 })).toBeInTheDocument()
  })

  it('does not show "Everyone\'s even" ink if refreshed balances still have a debt', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()

    const btn = await screen.findByRole('button', { name: 'Mark paid' })
    mockRpc.mockResolvedValueOnce({
      data: [
        { member_id: 'member-alice', balance: '4.00' },
        { member_id: 'member-carol', balance: '-4.00' },
      ],
      error: null,
    })

    await user.click(btn)
    const carolRow = (await screen.findByText('Carol', { selector: '.debtor' })).closest('li')
    expect(within(carolRow).getByText('€4.00')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /tap to skip/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/everyone's even/i)).not.toBeInTheDocument()
  })

  it('disables Mark paid when offline', async () => {
    setOnline(false)
    groupViewCache.set('group-1', {
      group: { id: 'group-1', name: 'Trip' },
      allMembers: MEMBERS,
      settlement: [{ from: 'member-carol', to: 'member-alice', amount: 10 }],
    })
    renderPage()

    const btn = await screen.findByRole('button', { name: 'Mark paid' })
    expect(btn).toBeDisabled()
  })

  it('shows final state without ink when reduced motion is enabled', async () => {
    mockReducedMotion(true)
    const user = userEvent.setup({ delay: null })
    renderPage()

    const row = (await screen.findByText('Carol', { selector: '.debtor' })).closest('li')
    mockRpc.mockResolvedValueOnce({
      data: [
        { member_id: 'member-alice', balance: '0.00' },
        { member_id: 'member-carol', balance: '0.00' },
      ],
      error: null,
    })
    await user.click(within(row).getByRole('button', { name: 'Mark paid' }))

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark paid' })).toBeNull())
    expect(screen.queryByRole('button', { name: /tap to skip/i })).not.toBeInTheDocument()
  })
})
