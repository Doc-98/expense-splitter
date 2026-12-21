// Black-box tests for docs/brief/offline-drafts-sync.md, B5.1.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import OfflineBanner from './OfflineBanner'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { setActiveOfflineUser, setCachedOfflineLastUpdated, updateOutboxEntry } from '../lib/offlineDb'
import {
  clearOutboxMemoryState,
  enqueueBillDraft,
  hydrateOutboxForUser,
} from '../lib/offlineOutbox'

const { client, auth } = vi.hoisted(() => {
  const user = { id: 'u1', email: 'nina@example.com' }
  return {
    client: { rpc: vi.fn(), from: vi.fn(), auth: { getSession: vi.fn() } },
    auth: { user, session: { user }, displayName: 'Nina' },
  }
})
vi.mock('../supabaseClient', () => ({ supabase: client }))
vi.mock('../context/AuthContext', async (original) => ({ ...(await original()), useAuth: () => auth }))

const hanging = []
const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
const setOnline = (value) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser('u1')
  clearOutboxMemoryState()
  setCachedOfflineLastUpdated(null)
  setOnline(false)
  // Never settles: keeps an online sync "in progress".
  client.rpc.mockReset().mockImplementation(() => new Promise((resolve) => hanging.push(resolve)))
  client.auth.getSession.mockReset().mockResolvedValue({ data: { session: auth.session }, error: null })
})
afterEach(async () => {
  // Release hung RPCs so the sync lock is free for the next test.
  for (let i = 0; i < 5; i++) {
    hanging.splice(0).forEach((resolve) => resolve({ data: { created: true }, error: null }))
    await new Promise((r) => setTimeout(r, 10))
  }
  cleanup()
  clearOutboxMemoryState()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
  setCachedOfflineLastUpdated(null)
})

async function seed(count, status) {
  await hydrateOutboxForUser('u1')
  for (let i = 0; i < count; i++) {
    const { entry } = await enqueueBillDraft({ userId: 'u1', groupId: 'g1', title: `Draft ${i}` })
    if (status) await updateOutboxEntry('u1', entry.id, { status, lastError: 'Category no longer exists' })
  }
  await hydrateOutboxForUser('u1')
}
const renderBanner = () =>
  render(
    <MemoryRouter>
      <OfflineBanner />
    </MemoryRouter>
  )

describe('OfflineBanner B5.1', () => {
  it('offline, no drafts, with last-updated time', () => {
    setCachedOfflineLastUpdated(Date.now() - 5 * 60_000)
    const { container } = renderBanner()
    const banner = container.querySelector('.status-offline')
    expect(banner.textContent).toContain("You're offline — showing saved data (last updated 5 min ago")
    expect(banner.textContent).toContain('New bills and payments save as drafts on this device.')
    expect(banner.textContent).not.toContain('Editing is turned off')
    expect(banner.querySelector('svg')).not.toBeNull()
    expect(screen.queryByRole('button', { name: /View drafts|Review/ })).toBeNull()
  })

  it('offline, no drafts, nothing saved', () => {
    const { container } = renderBanner()
    expect(container.querySelector('.status-offline').textContent).toContain('no saved data on this device yet')
  })

  it('offline with pending drafts shows the count and View drafts', async () => {
    await seed(2)
    const { container } = renderBanner()
    expect((await screen.findByRole('button', { name: 'View drafts' }))).toBeInTheDocument()
    expect(container.querySelector('.status-offline').textContent).toMatch(
      /You're offline — 2 change(\(s\)|s)? saved on this device\. They'll sync when you reconnect\./
    )
  })

  it('online with pending drafts shows syncing progress', async () => {
    await seed(1)
    setOnline(true)
    const { container } = renderBanner()
    expect(await screen.findByText(/Syncing 1 change(\(s\)|s)?…/)).toBeInTheDocument()
    expect(container.querySelector('.status-offline')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'View drafts' })).toBeInTheDocument()
  })

  it.each([false, true])('failed drafts show the error state (online=%s)', async (online) => {
    await seed(1, 'failed')
    setOnline(online)
    const { container } = renderBanner()
    expect(await screen.findByText(/1 draft(\(s\)|s)? couldn['’]t sync/)).toBeInTheDocument()
    const banner = container.querySelector('.status-error')
    // The warning triangle is drawn by CSS (.status-error::before), so there is no svg to assert.
    expect(banner).not.toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('renders nothing online with no drafts', async () => {
    await hydrateOutboxForUser('u1')
    setOnline(true)
    const { container } = renderBanner()
    expect(container.textContent).toBe('')
  })

  it('syncs automatically on mount when online', async () => {
    await seed(1)
    setOnline(true)
    renderBanner()
    await vi.waitFor(() => expect(client.rpc).toHaveBeenCalledWith('create_bill_draft', expect.anything()))
  })

  it('does not sync with an offline-fallback session', async () => {
    await seed(1)
    setOnline(true)
    auth.session.isOfflineFallback = true
    try {
      renderBanner()
      await new Promise((r) => setTimeout(r, 50))
      expect(client.rpc).not.toHaveBeenCalled()
    } finally {
      delete auth.session.isOfflineFallback
    }
  })
})
