import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import OfflineBanner from './OfflineBanner'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import {
  clearAllOfflineData,
  putOutboxEntry,
  setActiveOfflineUser,
  setCachedOfflineLastUpdated,
  writeOfflineSnapshot,
} from '../lib/offlineDb'
import { hydrateOfflineCachesForUser } from '../lib/offlineHydration'
import { clearOutboxMemoryState, enqueueBillDraft, hydrateOutboxForUser } from '../lib/offlineOutbox'

vi.mock('../supabaseClient', () => ({
  supabase: {
    rpc: vi.fn(async () => ({ data: { id: 'x', created: true }, error: null })),
  },
}))

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value,
  })
}

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser(null)
  clearOutboxMemoryState()
  setOnline(true)
  setCachedOfflineLastUpdated(null)
})

afterEach(async () => {
  await clearAllOfflineData()
  clearOutboxMemoryState()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
  setCachedOfflineLastUpdated(null)
})

describe('OfflineBanner', () => {
  it('renders nothing while online', () => {
    const { container } = render(<OfflineBanner />)
    expect(container.firstChild).toBeNull()
  })

  it('appears immediately when going offline and shows last updated time + non-colour-only icon', () => {
    setCachedOfflineLastUpdated(Date.now() - 5 * 60_000)
    render(<OfflineBanner />)
    expect(screen.queryByRole('status')).toBeNull()

    act(() => {
      setOnline(false)
      window.dispatchEvent(new Event('offline'))
    })

    const banner = screen.getByRole('status')
    expect(banner).toHaveClass('status-offline')
    expect(banner.textContent).toContain("You're offline")
    expect(banner.textContent).toContain('last updated 5 min ago')
    expect(banner.textContent).toContain('save as drafts')
    expect(banner.textContent).not.toContain('no saved data')
    expect(banner.querySelector('svg')).not.toBeNull()

    act(() => {
      setOnline(true)
      window.dispatchEvent(new Event('online'))
    })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('explains when no saved data exists on the device yet without mentioning last updated', () => {
    setOnline(false)
    render(<OfflineBanner />)
    const banner = screen.getByRole('status')
    expect(banner.textContent).toContain('no saved data on this device yet')
    expect(banner.textContent).not.toMatch(/last updated/i)
  })

  it('shows last-updated time hydrated from IndexedDB or written during the current online session', async () => {
    const fiveMinAgo = Date.now() - 5 * 60_000
    await writeOfflineSnapshot('user-a', 'spesa-cache-bill-view', 'bill-1', { a: 1 }, fiveMinAgo)
    await hydrateOfflineCachesForUser('user-a')

    render(<OfflineBanner />)
    act(() => {
      setOnline(false)
      window.dispatchEvent(new Event('offline'))
    })
    expect(screen.getByRole('status').textContent).toContain('last updated 5 min ago')
  })

  it('shows pending count offline with View drafts button and opens SyncQueueSheet', async () => {
    setActiveOfflineUser('user-a')
    setOnline(false)
    await enqueueBillDraft({ userId: 'user-a', groupId: 'g1', title: 'Train coffee', amount: 4.2 })

    render(<OfflineBanner />)
    const banner = screen.getByRole('status')
    expect(banner.textContent).toContain('1 change saved on this device')
    fireEvent.click(screen.getByRole('button', { name: 'View drafts' }))
    expect(await screen.findByRole('dialog', { name: 'Offline drafts' })).toBeInTheDocument()
    expect(screen.getByText('Train coffee')).toBeInTheDocument()
  })

  it('shows persistent status-error banner for failed drafts even when online and supports Discard', async () => {
    setActiveOfflineUser('user-a')
    setOnline(true)
    await putOutboxEntry({
      id: 'failed-1',
      userId: 'user-a',
      groupId: 'g1',
      type: 'create_bill',
      payload: { title: 'Lost category bill', amount: 12, categoryId: 'cat-gone' },
      status: 'failed',
      attempts: 1,
      lastError: 'The selected category was deleted from this group.',
      lastErrorCode: 'category_missing',
      createdAt: '2026-12-20T10:00:00Z',
      updatedAt: 100,
    })
    await hydrateOutboxForUser('user-a')

    render(<OfflineBanner />)
    const banner = screen.getByRole('status')
    expect(banner).toHaveClass('status-error')
    expect(banner.textContent).toContain("1 draft couldn’t sync")

    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect(await screen.findByRole('dialog', { name: 'Offline drafts' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Save as Uncategorized & retry/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.getByText('All offline drafts have synced.')).toBeInTheDocument())
  })
})
