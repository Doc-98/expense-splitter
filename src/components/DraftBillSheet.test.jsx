import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import DraftBillSheet from './DraftBillSheet'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { readOutboxEntry, setActiveOfflineUser, updateOutboxEntry } from '../lib/offlineDb'
import { clearOutboxMemoryState, enqueueBillDraft, hydrateOutboxForUser } from '../lib/offlineOutbox'

const { client, auth } = vi.hoisted(() => {
  const user = { id: 'u1', email: 'nina@example.com' }
  return {
    client: { rpc: vi.fn(), from: vi.fn(), auth: { getSession: vi.fn() } },
    auth: { user, session: { user, access_token: 'tok' }, displayName: 'Nina' },
  }
})
vi.mock('../supabaseClient', () => ({ supabase: client }))
vi.mock('../context/AuthContext', async (original) => ({ ...(await original()), useAuth: () => auth }))

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
const setOnline = (value) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })

const GROUP = { id: 'g1', name: 'Rome Trip', is_personal: false }
const MEMBERS = [
  { id: 'm1', name: 'Nina', active: true },
  { id: 'm2', name: 'Otto', active: true },
]
const CATEGORIES = [{ id: 'cat-valid', name: 'Groceries' }]

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser('u1')
  clearOutboxMemoryState()
  setOnline(false)
  client.rpc.mockReset().mockResolvedValue({ data: { created: true }, error: null, status: 200 })
  client.auth.getSession.mockReset().mockResolvedValue({ data: { session: auth.session }, error: null })
})

afterEach(() => {
  clearOutboxMemoryState()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
})

describe('DraftBillSheet', () => {
  it('strips deleted category and deleted member IDs on load so saving repairs category_missing / member_missing', async () => {
    const user = userEvent.setup()
    await hydrateOutboxForUser('u1')
    const { entry } = await enqueueBillDraft({
      userId: 'u1',
      groupId: 'g1',
      title: 'Broken draft',
      amount: 14,
      paidBy: 'm-deleted-guest',
      categoryId: 'cat-deleted',
      buyerIds: ['m1', 'm-deleted-guest'],
    })
    const failed = await updateOutboxEntry('u1', entry.id, {
      status: 'failed',
      lastErrorCode: 'category_missing',
      lastError: 'The selected category was deleted from this group.',
    })
    await hydrateOutboxForUser('u1')

    const onClose = vi.fn()
    render(<DraftBillSheet entry={failed} group={GROUP} members={MEMBERS} categories={CATEGORIES} onClose={onClose} />)

    // Offers both "Save as Uncategorized & retry" and "Retry" even offline
    expect(screen.getByRole('button', { name: 'Save as Uncategorized & retry' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()

    // Saving repairs deleted categoryId, deleted paidBy, and deleted buyerId
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))

    const stored = await readOutboxEntry('u1', entry.id)
    expect(stored.status).toBe('pending')
    expect(stored.payload.categoryId).toBeNull()
    expect(stored.payload.paidBy).toBeNull()
    expect(stored.payload.buyerIds).toEqual(['m1'])
  })

  it('shows a validation error when every buyer is deselected instead of silently selecting everyone', async () => {
    const user = userEvent.setup()
    await hydrateOutboxForUser('u1')
    const { entry } = await enqueueBillDraft({
      userId: 'u1',
      groupId: 'g1',
      title: 'Coffee',
      amount: 5,
      paidBy: 'm1',
      buyerIds: ['m1'],
    })
    await hydrateOutboxForUser('u1')

    const onClose = vi.fn()
    render(<DraftBillSheet entry={entry} group={GROUP} members={MEMBERS} categories={CATEGORIES} onClose={onClose} />)

    // Deselect Nina so zero buyers remain
    await user.click(screen.getByRole('button', { name: 'Nina' }))
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    expect(await screen.findByText(/choose at least one person/i)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect((await readOutboxEntry('u1', entry.id)).payload.buyerIds).toEqual(['m1'])
  })

  it('locks editing with an explanation after a transient send attempt, while keeping permanent failures editable', async () => {
    await hydrateOutboxForUser('u1')
    const { entry } = await enqueueBillDraft({ userId: 'u1', groupId: 'g1', title: 'Maybe sent', amount: 8, buyerIds: ['m1'] })
    const attempted = await updateOutboxEntry('u1', entry.id, { status: 'pending', attempts: 1 })
    await hydrateOutboxForUser('u1')

    const first = render(
      <DraftBillSheet entry={attempted} group={GROUP} members={MEMBERS} categories={CATEGORIES} onClose={vi.fn()} />
    )
    expect(screen.getByText(/already sent once before the connection dropped/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Title')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled()
    first.unmount()

    // Permanent failure stays editable
    const failed = await updateOutboxEntry('u1', entry.id, {
      status: 'failed',
      attempts: 1,
      lastError: 'Invalid details',
      lastErrorCode: 'validation',
    })
    await hydrateOutboxForUser('u1')
    render(<DraftBillSheet entry={failed} group={GROUP} members={MEMBERS} categories={CATEGORIES} onClose={vi.fn()} />)
    expect(screen.getByLabelText('Title')).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled()
  })

  it('requires confirmation before discarding a draft and maps 0 amount to null', async () => {
    const user = userEvent.setup()
    await hydrateOutboxForUser('u1')
    const { entry } = await enqueueBillDraft({ userId: 'u1', groupId: 'g1', title: 'Lunch', amount: 10, buyerIds: ['m1'] })
    await hydrateOutboxForUser('u1')

    const onClose = vi.fn()
    const first = render(
      <DraftBillSheet entry={entry} group={GROUP} members={MEMBERS} categories={CATEGORIES} onClose={onClose} />
    )

    // Zero amount maps to null
    const amtInput = screen.getByLabelText('Amount (optional)')
    await user.clear(amtInput)
    await user.type(amtInput, '0')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect((await readOutboxEntry('u1', entry.id)).payload.amount).toBeNull()
    first.unmount()

    // Discard confirmation
    const onClose2 = vi.fn()
    const fresh = await readOutboxEntry('u1', entry.id)
    render(<DraftBillSheet entry={fresh} group={GROUP} members={MEMBERS} categories={CATEGORIES} onClose={onClose2} />)
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(await screen.findByText(/Discard "Lunch"\?/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Discard draft' }))
    await waitFor(() => expect(onClose2).toHaveBeenCalledTimes(1))
    expect(await readOutboxEntry('u1', entry.id)).toBeNull()
  })
})
