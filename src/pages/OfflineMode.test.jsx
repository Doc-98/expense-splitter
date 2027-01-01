import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'
import { clearCachedPersonalGroupId, setCachedPersonalGroupId } from '../lib/personalGroupCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { groupViewCache } from '../lib/groupViewCache'
import { billViewCache } from '../lib/billViewCache'
import { groupHistoryCache } from '../lib/groupHistoryCache'
import { accountStatsPayloadCache, groupStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { deviceTimeZone } from '../lib/statsApi'
import { OFFLINE_READ_ONLY_MESSAGE } from '../lib/onlineStatus'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { clearAllOfflineData, readOutboxEntries, setActiveOfflineUser, updateOutboxEntry } from '../lib/offlineDb'
import {
  clearOutboxMemoryState,
  enqueueBillDraft,
  enqueuePaymentDraft,
  hydrateOutboxForUser,
  markOfflineDraftsWipedNotice,
  OFFLINE_WIPED_NOTICE_MESSAGE,
} from '../lib/offlineOutbox'
import Groups from './Groups'
import Login from './Login'
import GroupView from './GroupView'
import GroupSplit from './GroupSplit'
import NewBill from './NewBill'
import BillView from './BillView'
import History from './History'
import SettleUp from './SettleUp'
import RecordPayment from './RecordPayment'
import GroupStats from './GroupStats'
import AccountStats from './AccountStats'
import Settings from './Settings'
import JoinGroup from './JoinGroup'
import ImportBills from './ImportBills'
import ImportBankStatement from './ImportBankStatement'

const { mockFrom, mockRpc, mockChannel, mockRemoveChannel, mockGetSession, mockSignOut } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockGetSession: vi.fn(),
  mockSignOut: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: mockFrom,
    rpc: mockRpc,
    channel: mockChannel,
    removeChannel: mockRemoveChannel,
    auth: {
      getSession: mockGetSession,
      signOut: mockSignOut,
    },
  },
}))

vi.mock('../context/ThemeContext', () => ({ useTheme: () => ({ mode: 'system', theme: 'light', setMode: vi.fn() }) }))
vi.mock('../components/SettingsUpdatesSection', () => ({ default: () => <div /> }))

const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
const originalIndexedDb = globalThis.indexedDB

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value,
  })
}

const TEST_USER = { id: 'user-1', email: 'alice@example.com' }

function renderAt(path, routePath, element) {
  return render(
    <CurrencyProvider>
      <AuthContext.Provider value={{ session: { user: TEST_USER }, user: TEST_USER, displayName: 'Alice', setDisplayName: vi.fn() }}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={routePath} element={element} />
            <Route path="/groups/:groupId" element={<div>Group route</div>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </CurrencyProvider>
  )
}

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser(TEST_USER.id)
  clearOutboxMemoryState()
  if (!document.getElementById('print-root')) {
    const el = document.createElement('div')
    el.id = 'print-root'
    document.body.appendChild(el)
  }
  setOnline(false)
  clearAllLruCaches()
  clearCachedPersonalGroupId()
  mockFrom.mockReset()
  mockRpc.mockReset()
  mockChannel.mockReset()
  mockRemoveChannel.mockReset()
  mockGetSession.mockReset().mockResolvedValue({
    data: { session: { user: TEST_USER, access_token: 'tok' } },
    error: null,
  })
  mockSignOut.mockReset().mockResolvedValue({ error: null })
  // If any test unexpectedly calls Supabase while offline, fail loudly with Failed to fetch
  mockFrom.mockImplementation(() => {
    throw new Error('Failed to fetch')
  })
  mockRpc.mockRejectedValue(new Error('Failed to fetch'))
})

afterEach(async () => {
  cleanup()
  await clearAllOfflineData()
  clearOutboxMemoryState()
  setActiveOfflineUser(null)
  globalThis.indexedDB = originalIndexedDb
  document.getElementById('print-root')?.remove()
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
  clearAllLruCaches()
  clearCachedPersonalGroupId()
})

describe('Read-only offline mode across pages', () => {
  it('Groups renders cached groups offline with no network call, disables creation, and guards uncached Personal tab', () => {
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, [{ id: 'g1', name: 'Flat 3B', invite_code: 'abc' }])

    renderAt('/', '/', <Groups />)

    expect(screen.getByText('Flat 3B')).toBeInTheDocument()
    expect(screen.queryByText(/failed to fetch/i)).toBeNull()
    expect(mockFrom).not.toHaveBeenCalled()
    // A bill can still be made here, a group can't.
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(screen.getByRole('button', { name: /^New group Needs a connection/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /^New bill/ })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    // Clicking Personal when uncached shows a friendly offline message instead of hitting RPC
    fireEvent.click(screen.getByRole('button', { name: 'Personal' }))
    expect(screen.getByText(/personal space isn't saved on this device/i)).toBeInTheDocument()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('Groups opens cached Personal group directly while offline', () => {
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, [])
    setCachedPersonalGroupId('personal-1')

    renderAt('/', '/', <Groups />)
    fireEvent.click(screen.getByRole('button', { name: 'Personal' }))
    expect(screen.getByText('Group route')).toBeInTheDocument()
  })

  it('GroupView renders cached group, lets users queue offline bill drafts, and shows pending badge + balance note without calling Supabase', async () => {
    groupViewCache.set('g1', {
      group: { id: 'g1', name: 'Rome Trip', is_personal: false, admin_id: 'm1' },
      allMembers: [
        { id: 'm1', userId: 'user-1', name: 'Alice', active: true },
        { id: 'm2', userId: 'user-2', name: 'Bob', active: true },
      ],
      categories: [],
      bills: [
        { id: 'b1', title: 'Pizza', created_at: '2026-12-18T19:00:00Z', items: [{ id: 'i1', total_price: 24, item_shares: [] }] },
      ],
      billPersonalTotals: {},
      settlement: [{ from: 'm2', to: 'm1', amount: 12 }],
      weekTotal: 24,
      monthTotal: 24,
    })

    render(
      <CurrencyProvider>
        <AuthContext.Provider value={{ session: { user: TEST_USER }, user: TEST_USER, displayName: 'Alice', setDisplayName: vi.fn() }}>
          <MemoryRouter initialEntries={['/groups/g1']}>
            <Routes>
              <Route path="/groups/:groupId" element={<GroupSplit />}>
                <Route index element={null} />
                <Route path="bills/new" element={<NewBill />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </CurrencyProvider>
    )

    expect(screen.getByText('Rome Trip')).toBeInTheDocument()
    expect(screen.getByText('Pizza')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'New bill' }))

    fireEvent.change(screen.getByLabelText(/^Bill name/), { target: { value: 'Train tickets' } })
    fireEvent.click(screen.getByRole('button', { name: /^Split the total/ }))
    fireEvent.change(await screen.findByLabelText('Amount'), { target: { value: '18.50' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save bill/ }))

    await waitFor(() => expect(screen.getByText('Train tickets')).toBeInTheDocument())
    expect(screen.getByText('Pending sync')).toBeInTheDocument()
    expect(screen.getByText(/Balances don’t include 1 unsynced offline draft yet/i)).toBeInTheDocument()
    expect(await readOutboxEntries(TEST_USER.id)).toHaveLength(1)

    // Tapping the pending bill draft opens DraftBillSheet for editing
    fireEvent.click(screen.getByRole('button', { name: /Train tickets/i }))
    expect(await screen.findByRole('dialog', { name: 'Edit offline draft' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Express train tickets' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(screen.getByText('Express train tickets')).toBeInTheDocument())

    expect(screen.queryByText(/failed to fetch/i)).toBeNull()
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('GroupView and the new bill page say so when the group was never saved', () => {
    renderAt('/groups/g-unvisited', '/groups/:groupId', <GroupView />)
    expect(screen.getByText(/isn't saved on this device yet/i)).toBeInTheDocument()
    cleanup()

    renderAt('/groups/g-unvisited/bills/new', '/groups/:groupId/bills/new', <NewBill />)
    fireEvent.change(screen.getByLabelText(/^Bill name/), { target: { value: 'Train' } })
    expect(screen.getByRole('button', { name: /^Save bill/ })).toBeDisabled()
    expect(screen.getByText(/isn't saved on this device. Reconnect/i)).toBeInTheDocument()
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('BillView renders cached bill items offline and disables editing controls', () => {
    billViewCache.set('g1:b1', {
      group: { is_personal: false },
      bill: { id: 'b1', title: 'Gelato', created_at: '2026-12-18T15:00:00Z', paid_by: 'm1', note: 'Pistachio' },
      billPayers: [],
      allMembers: [
        { id: 'm1', userId: 'user-1', name: 'Alice', active: true },
        { id: 'm2', userId: 'user-2', name: 'Bob', active: true },
      ],
      categories: [],
      items: [
        { id: 'i1', name: 'Cone', unit_price: 4, quantity: 1, total_price: 4, item_shares: [{ member_id: 'm1', shares: 1 }] },
        { id: 'i2', name: 'Cup', unit_price: 5, quantity: 1, total_price: 5, item_shares: [{ member_id: 'm2', shares: 1 }] },
      ],
    })

    const { container } = renderAt('/groups/g1/bills/b1', '/groups/:groupId/bills/:billId', <BillView />)

    expect(container.textContent).toContain('Gelato')
    expect(container.textContent).toContain('Cone')
    expect(container.textContent).toContain('Cup')
    expect(container.textContent).toContain('Pistachio')
    // Everything else about it is behind this one, or its own sheet.
    expect(screen.getByRole('button', { name: 'Edit the bill' })).toBeDisabled()
    for (const name of [/^Cone/, /^Cup/]) expect(screen.getByRole('button', { name })).toBeDisabled()
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('SettleUp renders cached balances offline and disables Mark paid', () => {
    groupViewCache.set('g1', {
      group: { id: 'g1', name: 'Rome Trip' },
      allMembers: [
        { id: 'm1', userId: 'user-1', name: 'Alice', active: true },
        { id: 'm2', userId: 'user-2', name: 'Bob', active: true },
      ],
      settlement: [{ from: 'm1', to: 'm2', amount: 15 }],
    })

    renderAt('/groups/g1/settle-up', '/groups/:groupId/settle-up', <SettleUp />)

    expect(screen.getByText('Bob')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark paid' })).toBeDisabled()
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('RecordPayment disables the form when uncached and queues an offline payment draft when cached', async () => {
    const uncached = renderAt('/groups/g-uncached/record-payment', '/groups/:groupId/record-payment', <RecordPayment />)
    expect(screen.getByText(OFFLINE_READ_ONLY_MESSAGE)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled()
    uncached.unmount()

    groupViewCache.set('g1', {
      group: { id: 'g1', name: 'Rome Trip' },
      allMembers: [
        { id: 'm1', userId: 'user-1', name: 'Alice', active: true },
        { id: 'm2', userId: 'user-2', name: 'Bob', active: true },
      ],
    })
    renderAt('/groups/g1/record-payment', '/groups/:groupId/record-payment', <RecordPayment />)
    expect(screen.getByText(/save as a draft and sync/i)).toBeInTheDocument()
    for (const [side, name] of [['Choose who paid', /^You/], ['Choose who got it', /^Bob/]]) {
      fireEvent.click(screen.getByRole('button', { name: side }))
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }
    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '15.00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save payment draft' }))

    await waitFor(() => expect(screen.getByText('Group route')).toBeInTheDocument(), { timeout: 3000 })
    const entries = await readOutboxEntries(TEST_USER.id)
    expect(entries).toHaveLength(1)
    expect(entries[0].type).toBe('create_payment')
    expect(entries[0].payload.amount).toBe(15)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('GroupStats and AccountStats render cached payloads offline without network calls and disable Mark settled', ({ onTestFinished }) => {
    // The stats open on this month.
    vi.setSystemTime(new Date('2026-12-19T12:00:00'))
    onTestFinished(() => vi.useRealTimers())
    const tz = deviceTimeZone()
    groupStatsPayloadCache.set(statsCacheKey('g1', tz), {
      groupName: 'Rome Trip',
      isPersonal: false,
      members: [{ id: 'm1', name: 'Alice', active: true }],
      categories: [],
      payload: {
        version: 1,
        time_zone: tz,
        days: [
          {
            day: '2026-12-18',
            bill_count: 1,
            total: 2500,
            categories: { uncategorized: 2500 },
            members: { m1: { paid: 2500, consumed: 2500 } },
            top_bills: [{ id: 'b1', title: 'Dinner', created_at: '2026-12-18T19:00:00+00:00', total: 2500, payer_ids: ['m1'] }],
          },
        ],
      },
    })

    const { container: groupStatsContainer, unmount } = renderAt('/groups/g1/stats', '/groups/:groupId/stats', <GroupStats />)
    expect(groupStatsContainer.textContent).toContain('Rome Trip')
    expect(screen.queryByText(/failed to fetch/i)).toBeNull()
    expect(mockRpc).not.toHaveBeenCalled()
    unmount()

    accountStatsPayloadCache.set(statsCacheKey('user-1', tz), {
      thresholds: [],
      payload: {
        version: 1,
        time_zone: tz,
        groups: [{ id: 'g1', name: 'Rome Trip', is_personal: false, balance: 0 }],
        departed: [
          {
            snapshot_id: 'snap-1',
            group_id: 'g-old',
            name: 'Old Trip',
            balance: -1200,
            balance_settled: false,
            days: [{ day: '2026-12-10', paid: 0, consumed: 1200, categories: {} }],
          },
        ],
        categories: [],
        days: [{ day: '2026-12-18', group_id: 'g1', paid: 2500, consumed: 2500, categories: { uncategorized: 2500 } }],
      },
    })

    const { container: accountStatsContainer } = renderAt('/stats', '/stats', <AccountStats />)
    fireEvent.click(screen.getByRole('button', { name: 'Groups' }))
    expect(accountStatsContainer.textContent).toContain('Rome Trip')
    expect(screen.getByRole('button', { name: 'Mark settled' })).toBeDisabled()
    expect(screen.queryByText(/failed to fetch/i)).toBeNull()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('BillView shows a clear offline message when the bill was never saved', () => {
    renderAt('/groups/g1/bills/b-unvisited', '/groups/:groupId/bills/:billId', <BillView />)
    expect(screen.getByText(/this bill isn't saved on this device yet/i)).toBeInTheDocument()
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('History opens a payment offline, without a way to undo it', () => {
    groupHistoryCache.set('g1', {
      group: { id: 'g1', name: 'Trip' },
      allMembers: [
        { id: 'm1', userId: 'user-1', name: 'Alice', active: true },
        { id: 'm2', userId: 'user-2', name: 'Bob', active: true },
      ],
      payments: [{ id: 'p1', from_member: 'm2', to_member: 'm1', amount: 5, created_by: 'user-2', created_at: '2026-12-18T15:00:00Z' }],
    })
    renderAt('/groups/g1/history', '/groups/:groupId/history', <History />)
    fireEvent.click(screen.getByRole('button', { name: /Bob paid you/ }))
    expect(screen.getByText(/^Recorded by Bob/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('History shows offline message when unvisited and never poisons groupHistoryCache with an empty list', () => {
    groupViewCache.set('g1', {
      group: { id: 'g1', name: 'Rome Trip' },
      allMembers: [{ id: 'm1', userId: 'user-1', name: 'Alice', active: true }],
    })

    renderAt('/groups/g1/history', '/groups/:groupId/history', <History />)
    expect(screen.getByText(/payment history isn't saved on this device yet/i)).toBeInTheDocument()
    expect(groupHistoryCache.get('g1')).toBeUndefined()
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('Groups automatically reloads and clears stale offline errors when connectivity returns', async () => {
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, [{ id: 'g1', name: 'Old Local', invite_code: 'abc' }])
    renderAt('/', '/', <Groups />)

    // Trigger an offline Personal-tab error while offline
    fireEvent.click(screen.getByRole('button', { name: 'Personal' }))
    expect(screen.getByText(/personal space isn't saved on this device/i)).toBeInTheDocument()

    // Now come back online with fresh server data
    mockFrom.mockImplementation((table) => {
      if (table === 'group_members') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          then: (resolve) => resolve({ data: [{ group_id: 'g2' }], error: null }),
        }
        return chain
      }
      if (table === 'groups') {
        const chain = {
          select: () => chain,
          in: () => chain,
          eq: () => Promise.resolve({ data: [{ id: 'g2', name: 'Fresh Online', invite_code: 'xyz' }], error: null }),
        }
        return chain
      }
      throw new Error(`Unexpected table: ${table}`)
    })

    await act(async () => {
      setOnline(true)
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => expect(screen.getByText('Fresh Online')).toBeInTheDocument())
    expect(screen.queryByText(/personal space isn't saved/i)).toBeNull()
  })

  it('Settings disables server-backed profile edits offline while keeping Sign out enabled', () => {
    const overview = renderAt('/settings', '/settings', <Settings />)
    expect(screen.getByRole('button', { name: /Sign out/i })).toBeEnabled()
    overview.unmount()
    renderAt('/settings?section=profile', '/settings', <Settings />)
    expect(screen.getByLabelText('Save name')).toBeDisabled()
    expect(screen.getByLabelText('Choose your avatar')).toBeDisabled()
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('Settings warns before signing out when unsynced offline drafts exist, supports Sync & sign out, and hides sync when offline/failed/fallback', async () => {
    // 1. No drafts -> ordinary confirm without draft wording
    const plain = renderAt('/settings', '/settings', <Settings />)
    fireEvent.click(screen.getByRole('button', { name: /Sign out/i }))
    const plainDialog = await screen.findByRole('dialog')
    expect(plainDialog.textContent).not.toMatch(/draft/i)
    fireEvent.click(within(plainDialog).getByRole('button', { name: 'Cancel' }))
    plain.unmount()

    // 2. Offline with 1 pending draft -> Cancel + Sign out and delete drafts (danger), no Sync & sign out
    const { entry: p1 } = await enqueuePaymentDraft({
      userId: TEST_USER.id,
      groupId: 'g1',
      fromMember: 'm1',
      toMember: 'm2',
      amount: 12,
    })
    const offlineView = renderAt('/settings', '/settings', <Settings />)
    fireEvent.click(screen.getByRole('button', { name: /Sign out/i }))
    const offlineDialog = await screen.findByRole('dialog', { name: /Sign out with unsynced drafts/i })
    expect(offlineDialog.textContent).toMatch(/1 unsynced offline draft/i)
    expect(within(offlineDialog).getByRole('button', { name: 'Sign out and delete drafts' })).toHaveClass('btn-danger')
    expect(within(offlineDialog).queryByRole('button', { name: 'Sync & sign out' })).toBeNull()
    fireEvent.click(within(offlineDialog).getByRole('button', { name: 'Cancel' }))
    expect(mockSignOut).not.toHaveBeenCalled()
    offlineView.unmount()

    // 3. Online with any failed draft -> hides Sync & sign out
    setOnline(true)
    mockRpc.mockResolvedValue({ data: null, error: null })
    const { entry: f1 } = await enqueueBillDraft({ userId: TEST_USER.id, groupId: 'g1', title: 'Bad' })
    await updateOutboxEntry(TEST_USER.id, f1.id, { status: 'failed', lastError: 'x' })
    await hydrateOutboxForUser(TEST_USER.id)
    mockFrom.mockImplementation(() => {
      const chain = new Proxy(
        {},
        { get: (_t, prop) => (prop === 'then' ? (r) => Promise.resolve({ data: null, error: null }).then(r) : () => chain) }
      )
      return chain
    })
    const failedView = renderAt('/settings', '/settings', <Settings />)
    fireEvent.click(screen.getByRole('button', { name: /Sign out/i }))
    const failedDialog = await screen.findByRole('dialog')
    expect(failedDialog.textContent).toMatch(/2 unsynced offline drafts/i)
    expect(within(failedDialog).queryByRole('button', { name: 'Sync & sign out' })).toBeNull()
    failedView.unmount()

    // 4. Online with only pending drafts: Sync & sign out aborts if sync fails, succeeds & signs out if sync succeeds
    await updateOutboxEntry(TEST_USER.id, f1.id, { status: 'pending', lastError: null })
    await hydrateOutboxForUser(TEST_USER.id)
    mockRpc.mockImplementation(async (name) =>
      name === 'get_my_time_zone'
        ? { data: null, error: null }
        : { data: null, error: { message: 'Failed to fetch' }, status: 0 }
    )
    renderAt('/settings', '/settings', <Settings />)
    fireEvent.click(screen.getByRole('button', { name: /Sign out/i }))
    const syncDialog = await screen.findByRole('dialog')
    fireEvent.click(within(syncDialog).getByRole('button', { name: 'Sync & sign out' }))
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith('create_payment_draft', expect.anything()))
    await new Promise((r) => setTimeout(r, 30))
    expect(mockSignOut).not.toHaveBeenCalled()

    // Now RPC succeeds -> signs out
    mockRpc.mockResolvedValue({ data: { id: p1.id, created: true }, error: null, status: 200 })
    fireEvent.click(within(syncDialog).getByRole('button', { name: 'Sync & sign out' }))
    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1))
  })

  it('GroupView isolates drafts by group, counts payment drafts in balance note, and History shows Retry & Discard on failed payment drafts offline', async () => {
    groupViewCache.set('g1', {
      group: { id: 'g1', name: 'Rome Trip', is_personal: false, admin_id: 'm1' },
      allMembers: [
        { id: 'm1', userId: 'user-1', name: 'Alice', active: true },
        { id: 'm2', userId: 'user-2', name: 'Bob', active: true },
      ],
      categories: [],
      bills: [],
      billPersonalTotals: {},
      settlement: [{ from: 'm2', to: 'm1', amount: 12 }],
      weekTotal: 0,
      monthTotal: 0,
    })
    groupHistoryCache.set('g1', {
      group: { id: 'g1', name: 'Rome Trip' },
      allMembers: [
        { id: 'm1', userId: 'user-1', name: 'Alice', active: true },
        { id: 'm2', userId: 'user-2', name: 'Bob', active: true },
      ],
      payments: [],
    })

    // No drafts -> no balance note
    const emptyGroup = renderAt('/groups/g1', '/groups/:groupId', <GroupView />)
    expect(screen.getByText('Rome Trip')).toBeInTheDocument()
    expect(screen.queryByText(/unsynced offline draft/)).toBeNull()
    emptyGroup.unmount()

    // Seed pending + failed bill in g1, bill in g2, and failed payment in g1
    await enqueueBillDraft({ userId: TEST_USER.id, groupId: 'g1', title: 'Pending pizza', amount: 9 })
    const { entry: failedBill } = await enqueueBillDraft({ userId: TEST_USER.id, groupId: 'g1', title: 'Broken taxi', amount: 15 })
    await updateOutboxEntry(TEST_USER.id, failedBill.id, { status: 'failed', lastError: 'bad', lastErrorCode: 'validation' })
    await enqueueBillDraft({ userId: TEST_USER.id, groupId: 'g2', title: 'Other group bill', amount: 5 })
    const { entry: failedPay } = await enqueuePaymentDraft({
      userId: TEST_USER.id,
      groupId: 'g1',
      fromMember: 'm1',
      toMember: 'm2',
      amount: 20,
    })
    await updateOutboxEntry(TEST_USER.id, failedPay.id, { status: 'failed', lastError: 'member gone', lastErrorCode: 'member_missing' })
    await hydrateOutboxForUser(TEST_USER.id)

    const gv = renderAt('/groups/g1', '/groups/:groupId', <GroupView />)
    expect(screen.getByText('Pending pizza')).toBeInTheDocument()
    expect(screen.getByText('Broken taxi')).toBeInTheDocument()
    expect(screen.getByText('Pending sync')).toBeInTheDocument()
    expect(screen.getByText('Needs attention')).toBeInTheDocument()
    expect(screen.queryByText('Other group bill')).toBeNull()
    // 2 bill drafts + 1 payment draft = 3 unsynced offline drafts
    expect(screen.getByText(/Balances don['’]t include 3 unsynced offline drafts yet\./)).toBeInTheDocument()
    gv.unmount()

    // History shows failed payment draft with Retry & Discard even offline, and confirms Discard
    renderAt('/groups/g1/history', '/groups/:groupId/history', <History />)
    expect(screen.getByText('Needs attention')).toBeInTheDocument()
    expect(screen.getByText('Bob')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()

    // Clicking Retry offline resets status to Pending sync
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByText('Pending sync')).toBeInTheDocument())

    // Clicking Discard asks for confirmation, then removes the draft
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Discard draft' }))
    await waitFor(() => expect(screen.queryByText('Pending sync')).toBeNull())
  })

  it('Login shows the generic one-time wiped-drafts notice only when flagged', () => {
    const clean = renderAt('/login', '/login', <Login />)
    expect(screen.queryByText(OFFLINE_WIPED_NOTICE_MESSAGE)).toBeNull()
    clean.unmount()

    markOfflineDraftsWipedNotice()
    const first = renderAt('/login', '/login', <Login />)
    expect(screen.getByText(OFFLINE_WIPED_NOTICE_MESSAGE)).toBeInTheDocument()
    first.unmount()

    renderAt('/login', '/login', <Login />)
    expect(screen.queryByText(OFFLINE_WIPED_NOTICE_MESSAGE)).toBeNull()
  })

  it('write-only pages (JoinGroup, ImportBills, ImportBankStatement) show offline notices without calling Supabase', () => {
    const j = renderAt('/join/abc', '/join/:code', <JoinGroup />)
    expect(screen.getByText(/reconnect to join this group/i)).toBeInTheDocument()
    j.unmount()

    const ib = renderAt('/groups/g1/import', '/groups/:groupId/import', <ImportBills />)
    expect(screen.getByText(OFFLINE_READ_ONLY_MESSAGE)).toBeInTheDocument()
    ib.unmount()

    const bank = renderAt('/groups/g1/import-bank', '/groups/:groupId/import-bank', <ImportBankStatement />)
    expect(screen.getByText(OFFLINE_READ_ONLY_MESSAGE)).toBeInTheDocument()
    bank.unmount()

    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })
})
