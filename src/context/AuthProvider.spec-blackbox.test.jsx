// Black-box tests for docs/brief/offline-drafts-sync.md, B5.3 (revoked session on reconnect).
import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from './AuthProvider'
import { useAuth } from './AuthContext'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { readOutboxEntries, saveOfflineSession } from '../lib/offlineDb'
import { clearOutboxMemoryState, enqueueBillDraft } from '../lib/offlineOutbox'

const { auth, client } = vi.hoisted(() => {
  const auth = { getSession: vi.fn(), onAuthStateChange: vi.fn(), signOut: vi.fn() }
  return { auth, client: { auth, from: vi.fn(), rpc: vi.fn() } }
})
vi.mock('../supabaseClient', () => ({ supabase: client }))

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
const setOnline = (value) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
const KEY = 'spesa-offline-wiped-notice'
const NETWORK = { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 }

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  sessionStorage.clear()
  clearOutboxMemoryState()
  setOnline(false)
  auth.getSession.mockReset().mockResolvedValue({ data: { session: null }, error: NETWORK })
  auth.onAuthStateChange.mockReset().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  clearOutboxMemoryState()
  sessionStorage.clear()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
})

function Who() {
  const { user } = useAuth()
  return <div>{user ? `in:${user.id}` : 'out'}</div>
}

async function bootOffline({ drafts }) {
  await saveOfflineSession({ id: 'u1', email: 'nina@example.com' })
  if (drafts) await enqueueBillDraft({ userId: 'u1', groupId: 'g1', title: 'Secret dinner' })
  render(
    <AuthProvider>
      <Who />
    </AuthProvider>
  )
  await screen.findByText('in:u1')
}
async function reconnect(error) {
  auth.getSession.mockResolvedValue({ data: { session: null }, error })
  await act(async () => {
    setOnline(true)
    window.dispatchEvent(new Event('online'))
  })
}
const REVOKED = { name: 'AuthApiError', message: 'Invalid Refresh Token: Refresh Token Not Found', status: 400 }

describe('AuthProvider revoked session', () => {
  it('wipes drafts and sets a non-identifying notice flag', async () => {
    await bootOffline({ drafts: true })
    await reconnect(REVOKED)
    await screen.findByText('out')
    await waitFor(() => expect(sessionStorage.getItem(KEY)).not.toBeNull())
    expect(sessionStorage.getItem(KEY)).not.toMatch(/u1|nina|Secret/i)
    expect(await readOutboxEntries('u1')).toEqual([])
  })

  it('sets no flag when there were no drafts', async () => {
    await bootOffline({ drafts: false })
    await reconnect(REVOKED)
    await screen.findByText('out')
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })

  it('keeps drafts on a network error', async () => {
    await bootOffline({ drafts: true })
    await reconnect(NETWORK)
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.getByText('in:u1')).toBeInTheDocument()
    expect(await readOutboxEntries('u1')).toHaveLength(1)
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })
})
