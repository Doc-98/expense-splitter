import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import SyncQueueSheet from './SyncQueueSheet'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { readOutboxEntry, setActiveOfflineUser, updateOutboxEntry } from '../lib/offlineDb'
import { clearOutboxMemoryState, enqueueBillDraft, hydrateOutboxForUser, syncOutboxForUser } from '../lib/offlineOutbox'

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

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser('u1')
  clearOutboxMemoryState()
  setOnline(false)
  delete auth.session.isOfflineFallback
  client.rpc.mockReset().mockResolvedValue({ data: { created: true }, error: null, status: 200 })
  client.auth.getSession.mockReset().mockResolvedValue({ data: { session: auth.session }, error: null })
})

afterEach(() => {
  clearOutboxMemoryState()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
})

async function seedFailed(code) {
  await hydrateOutboxForUser('u1')
  const { entry } = await enqueueBillDraft({ userId: 'u1', groupId: 'g1', title: 'Gelato', categoryId: 'cat-1' })
  await updateOutboxEntry('u1', entry.id, {
    status: 'failed',
    lastErrorCode: code,
    lastError: 'Plain reason for the failure',
  })
  await hydrateOutboxForUser('u1')
  return entry
}

function renderSheet(props = {}) {
  return render(
    <MemoryRouter>
      <CurrencyProvider>
        <SyncQueueSheet open onClose={vi.fn()} {...props} />
      </CurrencyProvider>
    </MemoryRouter>
  )
}

describe('SyncQueueSheet', () => {
  it('shows a failed draft offline with its reason and Edit / Retry / Discard', async () => {
    const entry = await seedFailed('validation')
    const onEditBillDraft = vi.fn()
    const user = userEvent.setup()
    renderSheet({ onEditBillDraft })

    expect(await screen.findByText(/Gelato/)).toBeInTheDocument()
    expect(screen.getByText(/Plain reason for the failure/)).toBeInTheDocument()
    expect(screen.getByText(/Needs attention/)).toBeInTheDocument()
    for (const name of [/^Edit/, /^Retry/, /^Discard/]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
    expect(screen.queryByRole('button', { name: /Save as Uncategorized/ })).toBeNull()

    // onEditBillDraft callback is invoked when provided
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    expect(onEditBillDraft).toHaveBeenCalledWith(expect.objectContaining({ id: entry.id }))

    // Offline Retry resets status to pending without calling RPC
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(async () => expect((await readOutboxEntry('u1', entry.id)).status).toBe('pending'))
    expect(client.rpc).not.toHaveBeenCalled()
  })

  it.each(['member_missing', 'forbidden', 'conflict', 'category_missing'])(
    'offers Retry for a %s failure even offline',
    async (code) => {
      await seedFailed(code)
      renderSheet()
      await screen.findByText(/Gelato/)
      expect(screen.getByRole('button', { name: /^Retry/ })).toBeInTheDocument()
    }
  )

  it('category_missing offers "Save as Uncategorized & retry", which clears the category', async () => {
    const entry = await seedFailed('category_missing')
    const user = userEvent.setup()
    renderSheet()
    await user.click(await screen.findByRole('button', { name: 'Save as Uncategorized & retry' }))
    await waitFor(async () => {
      const stored = await readOutboxEntry('u1', entry.id)
      expect(stored.status).toBe('pending')
      expect(stored.payload.categoryId).toBeNull()
    })
  })

  it('confirms before discarding and disables actions while a draft is syncing', async () => {
    const user = userEvent.setup()
    await hydrateOutboxForUser('u1')
    const { entry: pending } = await enqueueBillDraft({ userId: 'u1', groupId: 'g1', title: 'Taxi' })
    renderSheet()
    expect(await screen.findByText('Taxi')).toBeInTheDocument()

    // Clicking Discard opens confirmation; Cancel keeps the draft
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(await screen.findByText(/Discard "Taxi"\?/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await readOutboxEntry('u1', pending.id)).not.toBeNull()

    // Confirming Discard deletes the draft
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    await user.click(await screen.findByRole('button', { name: 'Discard draft' }))
    await waitFor(async () => expect(await readOutboxEntry('u1', pending.id)).toBeNull())

    // While a draft is actively syncing, Edit and Discard are disabled
    const { entry: inflight } = await enqueueBillDraft({ userId: 'u1', groupId: 'g1', title: 'Train' })
    let releaseRpc
    client.rpc.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseRpc = resolve
        })
    )
    setOnline(true)
    const syncPromise = syncOutboxForUser('u1', client)
    expect(await screen.findByText('Syncing')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Discard' })).toBeDisabled()

    releaseRpc({ data: { id: inflight.id, created: true }, error: null, status: 200 })
    await syncPromise
    await waitFor(() => expect(screen.getByText('All offline drafts have synced.')).toBeInTheDocument())
  })

  it('hides Sync now under an offline-fallback session even when navigator.onLine is true', async () => {
    await seedFailed('validation')
    setOnline(true)
    auth.session.isOfflineFallback = true
    renderSheet()
    await screen.findByText(/Gelato/)
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull()
  })
})
