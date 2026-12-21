// Black-box tests for docs/brief/offline-drafts-sync.md, B2.2 (offline RecordPayment).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecordPayment from './RecordPayment'
import { setGroupViewPreferences } from '../lib/groupViewPreferences'
import { groupViewCache } from '../lib/groupViewCache'
import { clearAllLruCaches } from '../lib/lruCache'
import { OFFLINE_READ_ONLY_MESSAGE } from '../lib/onlineStatus'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { readOutboxEntries, setActiveOfflineUser } from '../lib/offlineDb'
import { clearOutboxMemoryState } from '../lib/offlineOutbox'

const { client, mockNavigate } = vi.hoisted(() => ({
  client: { rpc: vi.fn(), from: vi.fn(), auth: { getSession: vi.fn() } },
  mockNavigate: vi.fn(),
}))
vi.mock('../supabaseClient', () => ({ supabase: client }))
vi.mock('../context/AuthContext', async (original) => ({
  ...(await original()),
  useAuth: () => ({ user: { id: 'u1' }, session: { user: { id: 'u1' } } }),
}))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => mockNavigate,
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
const MEMBERS = [
  { id: 'm1', name: 'Nina', active: true },
  { id: 'm2', name: 'Otto', active: true },
]

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser('u1')
  clearOutboxMemoryState()
  clearAllLruCaches()
  localStorage.clear()
  setGroupViewPreferences({ paymentFormLayout: 'dropdowns' })
  mockNavigate.mockReset()
  client.from.mockReset()
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
})
afterEach(() => {
  clearOutboxMemoryState()
  clearAllLruCaches()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
})

const cache = (members) =>
  groupViewCache.set('group-1', { group: { id: 'group-1', name: 'Beach Trip' }, allMembers: members })
const submitButton = (container) => container.querySelector('form button[type="submit"]')

async function fill(user, amount) {
  await user.selectOptions(screen.getByLabelText('Who paid'), 'm1')
  await user.selectOptions(screen.getByLabelText('Who received it'), 'm2')
  await user.type(screen.getByPlaceholderText('0.00'), amount)
}
const field = (e, key) => e?.payload?.[key] ?? e?.[key]

describe('RecordPayment offline', () => {
  it('saves a payment draft and returns to the group with a notice', async () => {
    cache(MEMBERS)
    const user = userEvent.setup()
    const { container } = render(<RecordPayment />)
    expect(
      screen.getByText("You're offline — this payment will save as a draft and sync when you reconnect.")
    ).toBeInTheDocument()
    await fill(user, '12,35')
    await user.click(submitButton(container))
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/groups/group-1', {
        state: { notice: 'Payment saved offline — will sync when you reconnect.' },
      })
    )
    const drafts = await readOutboxEntries('u1')
    expect(drafts).toHaveLength(1)
    expect(drafts[0].type).toBe('create_payment')
    expect(field(drafts[0], 'fromMember')).toBe('m1')
    expect(field(drafts[0], 'toMember')).toBe('m2')
    expect(field(drafts[0], 'amount')).toBe(12.35)
    expect(client.from).not.toHaveBeenCalled()
  })

  it.each(['0', '-3'])('cannot save amount %s', async (amount) => {
    cache(MEMBERS)
    const user = userEvent.setup()
    const { container } = render(<RecordPayment />)
    await fill(user, amount)
    expect(submitButton(container)).toBeDisabled()
  })

  it('stays put with .status-error when the draft cannot be persisted', async () => {
    cache(MEMBERS)
    const user = userEvent.setup()
    const { container } = render(<RecordPayment />)
    await fill(user, '5')
    globalThis.indexedDB = undefined
    await user.click(submitButton(container))
    await waitFor(() => expect(container.querySelector('.status-error')).not.toBeNull())
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('0.00')).toHaveValue('5')
  })

  it('stays disabled with fewer than 2 cached members', () => {
    cache([MEMBERS[0]])
    const { container } = render(<RecordPayment />)
    expect(screen.getByText(OFFLINE_READ_ONLY_MESSAGE)).toBeInTheDocument()
    expect(screen.getByPlaceholderText('0.00')).toBeDisabled()
    expect(submitButton(container)).toBeDisabled()
  })
})
