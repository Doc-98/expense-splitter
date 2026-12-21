// Black-box tests for docs/brief/offline-drafts-sync.md, Q3 / B5 (SyncQueueSheet).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import SyncQueueSheet from './SyncQueueSheet'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { readOutboxEntry, setActiveOfflineUser, updateOutboxEntry } from '../lib/offlineDb'
import { clearOutboxMemoryState, enqueueBillDraft, hydrateOutboxForUser } from '../lib/offlineOutbox'

const { client, auth } = vi.hoisted(() => {
  const user = { id: 'u1', email: 'nina@example.com' }
  return {
    client: { rpc: vi.fn(), from: vi.fn(), auth: { getSession: vi.fn() } },
    auth: { user, session: { user }, displayName: 'Nina' },
  }
})
vi.mock('../supabaseClient', () => ({ supabase: client }))
vi.mock('../context/AuthContext', async (original) => ({ ...(await original()), useAuth: () => auth }))

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser('u1')
  clearOutboxMemoryState()
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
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
const renderSheet = () =>
  render(
    <MemoryRouter>
      <CurrencyProvider>
        <SyncQueueSheet open onClose={vi.fn()} onEditBillDraft={vi.fn()} />
      </CurrencyProvider>
    </MemoryRouter>
  )

describe('SyncQueueSheet', () => {
  it('shows a failed draft with its reason and Edit / Retry / Discard', async () => {
    await seedFailed('validation')
    renderSheet()
    expect(await screen.findByText(/Gelato/)).toBeInTheDocument()
    expect(screen.getByText(/Plain reason for the failure/)).toBeInTheDocument()
    expect(screen.getByText(/Needs attention/)).toBeInTheDocument()
    for (const name of [/^Edit/, /^Retry/, /^Discard/]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
    expect(screen.queryByRole('button', { name: /Save as Uncategorized/ })).toBeNull()
  })

  it.each(['member_missing', 'forbidden', 'conflict', 'category_missing'])(
    'offers Retry for a %s failure',
    async (code) => {
      await seedFailed(code)
      renderSheet()
      await screen.findByText(/Gelato/)
      expect(screen.getByRole('button', { name: /^Retry/ })).toBeInTheDocument()
    }
  )

  it('category_missing offers "Save as Uncategorized & retry", which clears the category', async () => {
    const entry = await seedFailed('category_missing')
    renderSheet()
    await userEvent.click(await screen.findByRole('button', { name: 'Save as Uncategorized & retry' }))
    await waitFor(async () => {
      const stored = await readOutboxEntry('u1', entry.id)
      expect(stored.status).toBe('pending')
      expect(stored.payload?.categoryId ?? stored.categoryId ?? null).toBeNull()
    })
  })
})
