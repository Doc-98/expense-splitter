import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'
import { clearCachedPersonalGroupId, setCachedPersonalGroupId } from '../lib/personalGroupCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { groupViewCache } from '../lib/groupViewCache'
import { billViewCache } from '../lib/billViewCache'
import { accountStatsPayloadCache, groupStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { deviceTimeZone } from '../lib/statsApi'
import { OFFLINE_READ_ONLY_MESSAGE } from '../lib/onlineStatus'
import Groups from './Groups'
import GroupView from './GroupView'
import BillView from './BillView'
import SettleUp from './SettleUp'
import RecordPayment from './RecordPayment'
import GroupStats from './GroupStats'
import AccountStats from './AccountStats'

const { mockFrom, mockRpc, mockChannel, mockRemoveChannel } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: mockFrom,
    rpc: mockRpc,
    channel: mockChannel,
    removeChannel: mockRemoveChannel,
  },
}))

const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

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
  // If any test unexpectedly calls Supabase while offline, fail loudly with Failed to fetch
  mockFrom.mockImplementation(() => {
    throw new Error('Failed to fetch')
  })
  mockRpc.mockRejectedValue(new Error('Failed to fetch'))
})

afterEach(() => {
  document.getElementById('print-root')?.remove()
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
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
    expect(screen.getByLabelText('New group name')).toBeDisabled()
    expect(screen.getByLabelText('Create group')).toBeDisabled()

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

  it('GroupView renders cached group, bills, and disables NewBillForm offline without calling Supabase', () => {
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

    renderAt('/groups/g1', '/groups/:groupId', <GroupView />)

    expect(screen.getByText('Rome Trip')).toBeInTheDocument()
    expect(screen.getByText('Pizza')).toBeInTheDocument()
    expect(screen.getByLabelText('New bill')).toBeDisabled()
    expect(screen.queryByText(/failed to fetch/i)).toBeNull()
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('GroupView shows a clear offline message when the group was never saved', () => {
    renderAt('/groups/g-unvisited', '/groups/:groupId', <GroupView />)
    expect(screen.getByText(/isn't saved on this device yet/i)).toBeInTheDocument()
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
    expect(screen.getByLabelText('Rename Gelato')).toBeDisabled()
    expect(screen.getByLabelText('Add item')).toBeDisabled()
    expect(screen.getByRole('button', { name: /Take photo/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Try sample items/i })).toBeDisabled()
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

  it('RecordPayment disables the form and shows offline read-only message', () => {
    renderAt('/groups/g1/record-payment', '/groups/:groupId/record-payment', <RecordPayment />)

    expect(screen.getByText(OFFLINE_READ_ONLY_MESSAGE)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled()
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('GroupStats and AccountStats render cached payloads offline without network calls and disable Mark settled', () => {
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
    expect(accountStatsContainer.textContent).toContain('Rome Trip')
    expect(screen.getByRole('button', { name: 'Mark settled' })).toBeDisabled()
    expect(screen.queryByText(/failed to fetch/i)).toBeNull()
    expect(mockRpc).not.toHaveBeenCalled()
  })
})
