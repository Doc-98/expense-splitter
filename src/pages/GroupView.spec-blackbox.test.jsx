// Black-box tests for docs/brief/offline-drafts-sync.md, B5.2 (draft rows in GroupView and History).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import GroupView from './GroupView'
import History from './History'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupViewCache } from '../lib/groupViewCache'
import { groupHistoryCache } from '../lib/groupHistoryCache'
import { clearAllLruCaches } from '../lib/lruCache'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { setActiveOfflineUser, updateOutboxEntry } from '../lib/offlineDb'
import {
  clearOutboxMemoryState,
  enqueueBillDraft,
  enqueuePaymentDraft,
  hydrateOutboxForUser,
} from '../lib/offlineOutbox'

const { client } = vi.hoisted(() => ({
  client: {
    rpc: vi.fn(),
    from: vi.fn(),
    channel: vi.fn(),
    removeChannel: vi.fn(),
    auth: { getSession: vi.fn() },
  },
}))
vi.mock('../supabaseClient', () => ({ supabase: client }))

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
const USER = { id: 'u1', email: 'nina@example.com' }
const MEMBERS = [
  { id: 'm1', userId: 'u1', name: 'Nina', active: true },
  { id: 'm2', userId: 'u2', name: 'Otto', active: true },
]
const GROUP = { id: 'g1', name: 'Rome Trip', is_personal: false, admin_id: 'm1' }

beforeEach(async () => {
  if (!document.getElementById('print-root')) {
    const el = document.createElement('div')
    el.id = 'print-root'
    document.body.appendChild(el)
  }
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser('u1')
  clearOutboxMemoryState()
  clearAllLruCaches()
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
  client.rpc.mockReset().mockRejectedValue(new Error('Failed to fetch'))
  // Offline: every query resolves with a fetch error, as supabase-js does; realtime channels are inert.
  const failingQuery = () => {
    const chain = new Proxy(
      {},
      {
        get: (_t, prop) =>
          prop === 'then'
            ? (resolve, reject) =>
                Promise.resolve({ data: null, error: { message: 'TypeError: Failed to fetch' } }).then(resolve, reject)
            : () => chain,
      },
    )
    return chain
  }
  client.from.mockReset().mockImplementation(failingQuery)
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: vi.fn() }
  client.channel.mockReset().mockReturnValue(channel)
  groupViewCache.set('g1', {
    group: GROUP,
    allMembers: MEMBERS,
    categories: [],
    bills: [],
    billPersonalTotals: {},
    settlement: [{ from: 'm2', to: 'm1', amount: 12 }],
    weekTotal: 0,
    monthTotal: 0,
  })
  groupHistoryCache.set('g1', { group: GROUP, allMembers: MEMBERS, payments: [] })
  await hydrateOutboxForUser('u1')
})
afterEach(() => {
  clearOutboxMemoryState()
  clearAllLruCaches()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
})

const renderAt = (path, routePath, element) =>
  render(
    <CurrencyProvider>
      <AuthContext.Provider value={{ session: { user: USER }, user: USER, displayName: 'Nina', setDisplayName: vi.fn() }}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={routePath} element={element} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </CurrencyProvider>
  )
const bill = (title, groupId = 'g1') => enqueueBillDraft({ userId: 'u1', groupId, title, amount: 9 })
const payment = () =>
  enqueuePaymentDraft({ userId: 'u1', groupId: 'g1', fromMember: 'm2', toMember: 'm1', amount: 4.5 })

describe('GroupView draft rows', () => {
  it('shows this group\'s pending and failed bill drafts and the balance note', async () => {
    await bill('Pending pizza')
    const { entry } = await bill('Broken taxi')
    await updateOutboxEntry('u1', entry.id, { status: 'failed', lastError: 'x', lastErrorCode: 'validation' })
    await bill('Other group bill', 'g2')
    await hydrateOutboxForUser('u1')
    renderAt('/groups/g1', '/groups/:groupId', <GroupView />)
    expect(await screen.findByText('Pending pizza')).toBeInTheDocument()
    expect(screen.getByText('Broken taxi')).toBeInTheDocument()
    expect(screen.getByText('Pending sync')).toBeInTheDocument()
    expect(screen.getByText('Needs attention')).toBeInTheDocument()
    expect(screen.queryByText('Other group bill')).toBeNull()
    expect(screen.getByText(/Balances don['’]t include 2 unsynced offline draft(\(s\)|s)? yet\./)).toBeInTheDocument()
  })

  it('counts payment drafts in the balance note ("any draft")', async () => {
    await payment()
    renderAt('/groups/g1', '/groups/:groupId', <GroupView />)
    expect(
      await screen.findByText(/Balances don['’]t include 1 unsynced offline draft(\(s\)|s)? yet\./)
    ).toBeInTheDocument()
  })

  it('shows no note without drafts', async () => {
    renderAt('/groups/g1', '/groups/:groupId', <GroupView />)
    await screen.findByText('Rome Trip')
    expect(screen.queryByText(/unsynced offline draft/)).toBeNull()
  })
})

describe('History payment drafts', () => {
  it('shows a queued payment with a badge and Retry / Discard', async () => {
    const { entry } = await payment()
    await updateOutboxEntry('u1', entry.id, { status: 'failed', lastError: 'x', lastErrorCode: 'validation' })
    await hydrateOutboxForUser('u1')
    renderAt('/groups/g1/history', '/groups/:groupId/history', <History />)
    await waitFor(() => expect(screen.getByText('Needs attention')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^Retry/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Discard/ })).toBeInTheDocument()
  })

  it('shows Pending sync for a pending payment', async () => {
    await payment()
    renderAt('/groups/g1/history', '/groups/:groupId/history', <History />)
    expect(await screen.findByText('Pending sync')).toBeInTheDocument()
  })
})
