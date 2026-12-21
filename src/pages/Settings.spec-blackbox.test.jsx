// Black-box tests for docs/brief/offline-drafts-sync.md, Q6 / B5.3 (sign-out with unsynced drafts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import Settings from './Settings'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { setActiveOfflineUser, updateOutboxEntry } from '../lib/offlineDb'
import { clearOutboxMemoryState, enqueueBillDraft, hydrateOutboxForUser } from '../lib/offlineOutbox'

const { client, mockSignOut } = vi.hoisted(() => ({
  client: { rpc: vi.fn(), from: vi.fn(), auth: { getSession: vi.fn(), signOut: vi.fn() } },
  mockSignOut: vi.fn(),
}))
vi.mock('../supabaseClient', () => ({ supabase: client }))
vi.mock('../lib/signOut', () => ({ signOutAndClearCaches: mockSignOut }))
vi.mock('../context/AuthContext', async (original) => {
  const user = { id: 'u1' }
  const value = { user, session: { user }, displayName: 'Nina', setDisplayName: () => {} }
  return { ...(await original()), useAuth: () => value }
})
vi.mock('../context/CurrencyContext', () => ({
  useCurrency: () => ({ code: 'EUR', symbol: '€', setCurrency: () => {}, format: String }),
  CURRENCIES: [{ code: 'EUR', symbol: '€', name: 'Euro' }],
}))
vi.mock('../components/BudgetsSection', () => ({ default: () => <div /> }))
vi.mock('../components/ScanSettingsSection', () => ({ default: () => <div /> }))
vi.mock('../components/GuideSection', () => ({ default: () => <div /> }))
vi.mock('../components/AboutSection', () => ({ default: () => <div /> }))
vi.mock('../components/SettingsGroupsSection', () => ({ default: () => <div /> }))
vi.mock('../components/SettingsLayoutSection', () => ({ default: () => <div /> }))
vi.mock('../components/SettingsUpdatesSection', () => ({ default: () => <div /> }))

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
const setOnline = (value) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })

beforeEach(async () => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser('u1')
  clearOutboxMemoryState()
  setOnline(false)
  mockSignOut.mockReset().mockResolvedValue()
  client.from.mockReset().mockImplementation(() => {
    const chain = new Proxy(
      {},
      { get: (_t, p) => (p === 'then' ? (r) => Promise.resolve({ data: null, error: null }).then(r) : () => chain) }
    )
    return chain
  })
  client.rpc.mockReset().mockResolvedValue({ data: { created: true }, error: null })
  client.auth.getSession.mockReset().mockResolvedValue({ data: { session: { user: { id: 'u1' } } }, error: null })
  await hydrateOutboxForUser('u1')
})
afterEach(() => {
  clearOutboxMemoryState()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
})

async function seed(count, status) {
  for (let i = 0; i < count; i++) {
    const { entry } = await enqueueBillDraft({ userId: 'u1', groupId: 'g1', title: `Draft ${i}` })
    if (status) await updateOutboxEntry('u1', entry.id, { status, lastError: 'x' })
  }
  await hydrateOutboxForUser('u1')
}
async function openConfirm(user) {
  render(
    <MemoryRouter initialEntries={['/settings']}>
      <Settings />
    </MemoryRouter>
  )
  await user.click(screen.getAllByRole('button', { name: /sign out/i })[0])
  return screen.findByRole('dialog')
}
const message = (n) =>
  new RegExp(
    `You have ${n} unsynced offline draft(\\(s\\)|s)? on this device\\. Signing out will permanently delete them so nobody else can see your data\\.`
  )
const SYNC = 'Sync & sign out'
const DELETE = 'Sign out and delete drafts'

describe('Settings sign-out with drafts', () => {
  it('offline: shows the count, Cancel and the danger button, but no sync option', async () => {
    await seed(2)
    const user = userEvent.setup()
    const dialog = await openConfirm(user)
    await waitFor(() => expect(dialog.textContent).toMatch(message(2)))
    expect(within(dialog).getByRole('button', { name: DELETE })).toHaveClass('btn-danger')
    expect(within(dialog).queryByRole('button', { name: SYNC })).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(mockSignOut).not.toHaveBeenCalled()
  })

  it('counts failed drafts and hides sync when any failed', async () => {
    await seed(1)
    await seed(1, 'failed')
    setOnline(true)
    const user = userEvent.setup()
    const dialog = await openConfirm(user)
    await waitFor(() => expect(dialog.textContent).toMatch(message(2)))
    expect(within(dialog).queryByRole('button', { name: SYNC })).toBeNull()
  })

  it('delete option signs out', async () => {
    await seed(1)
    const user = userEvent.setup()
    const dialog = await openConfirm(user)
    await user.click(await within(dialog).findByRole('button', { name: DELETE }))
    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1))
  })

  it('Sync & sign out syncs first, then signs out', async () => {
    await seed(1)
    setOnline(true)
    const user = userEvent.setup()
    const dialog = await openConfirm(user)
    await user.click(await within(dialog).findByRole('button', { name: SYNC }))
    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1))
    expect(client.rpc).toHaveBeenCalledWith('create_bill_draft', expect.anything())
  })

  it('Sync & sign out aborts if a draft stays unsynced', async () => {
    await seed(1)
    setOnline(true)
    client.rpc.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' }, status: 0 })
    const user = userEvent.setup()
    const dialog = await openConfirm(user)
    await user.click(await within(dialog).findByRole('button', { name: SYNC }))
    await waitFor(() => expect(client.rpc).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(mockSignOut).not.toHaveBeenCalled()
  })

  it('no drafts: ordinary confirm without draft wording', async () => {
    const user = userEvent.setup()
    const dialog = await openConfirm(user)
    expect(dialog.textContent).not.toMatch(/draft/i)
  })
})
