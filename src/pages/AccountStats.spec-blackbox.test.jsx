import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AccountStats from './AccountStats'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'

const { mockFrom, mockRpc, mockFetchThresholds } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockFetchThresholds: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: { from: mockFrom, rpc: mockRpc },
}))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-me' } }),
}))
vi.mock('../lib/thresholds', () => ({
  fetchThresholds: mockFetchThresholds,
}))
vi.mock('react-router-dom', () => ({
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const G_FLAT = '11111111-1111-4111-8111-111111111111'
const G_ME = '22222222-2222-4222-8222-222222222222'
const G_OLD = '33333333-3333-4333-8333-333333333333'
const G_DORMANT = '55555555-5555-4555-8555-555555555555'
const SNAP_OLD = '44444444-4444-4444-8444-444444444444'
const SNAP_DORMANT = '66666666-6666-4666-8666-666666666666'

function b5AccountPayload(overrides = {}) {
  return {
    version: 1,
    time_zone: 'Europe/Rome',
    groups: [
      { id: G_FLAT, name: 'Flat', is_personal: false, member_id: 'm-a-flat', balance: -37783 },
      { id: G_ME, name: 'Me', is_personal: true, member_id: 'm-a-me', balance: 0 },
    ],
    categories: [
      { key: 'groceries', name: 'Groceries', color: 'teal' },
      { key: 'rent', name: 'Rent', color: 'indigo' },
      { key: 'uncategorized', name: 'Uncategorized', color: null },
    ],
    days: [
      {
        day: '2026-02-01',
        group_id: G_FLAT,
        paid: 3500,
        consumed: 1283,
        categories: { groceries: 283, uncategorized: 1000 },
      },
      {
        day: '2026-02-01',
        group_id: G_ME,
        paid: 250,
        consumed: 250,
        categories: { groceries: 250 },
      },
      {
        day: '2026-03-01',
        group_id: G_FLAT,
        paid: 0,
        consumed: 45000,
        categories: { rent: 45000 },
      },
    ],
    departed: [
      {
        snapshot_id: SNAP_OLD,
        group_id: G_OLD,
        group_name: 'Old trip',
        left_at: '2026-02-20T10:00:00+00:00',
        balance: -1230,
        balance_settled: false,
        days: [
          { day: '2026-01-15', paid: 0, consumed: 400, categories: {} },
          { day: '2026-02-03', paid: 1250, consumed: 625, categories: { groceries: 625 } },
        ],
      },
    ],
    ...overrides,
  }
}

let statsRpcResult
let snapshotUpdates

function makeUpdateBuilder(payload) {
  const eqCalls = []
  const record = { payload, eqCalls }
  snapshotUpdates.push(record)
  const builder = {
    eq(col, val) {
      eqCalls.push([col, val])
      return builder
    },
    then(resolve, reject) {
      return Promise.resolve({ data: null, error: null }).then(resolve, reject)
    },
  }
  return builder
}

function renderPage() {
  const result = render(
    <CurrencyProvider>
      <AccountStats />
    </CurrencyProvider>
  )
  return { ...result, page: within(result.container) }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 1, 15, 12, 0, 0))

  clearAllLruCaches()
  localStorage.clear()
  sessionStorage.clear()

  if (!document.getElementById('print-root')) {
    const printRoot = document.createElement('div')
    printRoot.id = 'print-root'
    document.body.appendChild(printRoot)
  }

  statsRpcResult = { data: b5AccountPayload(), error: null }
  snapshotUpdates = []

  mockFetchThresholds.mockReset().mockResolvedValue([])
  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'departure_snapshots') {
      return { update: (payload) => makeUpdateBuilder(payload) }
    }
    throw new Error(`unexpected table: ${table}`)
  })
  mockRpc.mockReset().mockImplementation((fn) => {
    if (fn === 'get_account_stats') return Promise.resolve(statsRpcResult)
    throw new Error(`unexpected rpc: ${fn}`)
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('AccountStats (RPC-backed)', () => {
  it('renders B5 worked-example figures, invariant overall balance, By category, By group and By month', async () => {
    const user = userEvent.setup({ delay: null })
    const { page } = renderPage()

    // Feb 2026: you fronted €50.00, your share €21.58, overall balance -€390.13
    await page.findByText('€50.00')
    expect(page.getByText('€21.58')).toBeInTheDocument()
    expect(page.getByText(/([−-]€|€[−-])390\.13/)).toBeInTheDocument()

    // By category uses oldest spelling "Groceries" (€11.58) and "Uncategorized" (€10.00)
    expect(page.getByText('Groceries')).toBeInTheDocument()
    expect(page.getByText('€11.58')).toBeInTheDocument()
    expect(page.getByText('Uncategorized')).toBeInTheDocument()
    expect(page.getByText('€10.00')).toBeInTheDocument()

    // By group: alphabetical live groups Flat, Me + departed Old trip (left) with unsettled balance + Mark settled
    expect(page.getByText('Flat')).toBeInTheDocument()
    expect(page.getByText('Me')).toBeInTheDocument()
    expect(page.getByText('€35.00')).toBeInTheDocument()
    expect(page.getByText('€12.83')).toBeInTheDocument()
    expect(page.getAllByText('€2.50').length).toBeGreaterThanOrEqual(2)
    expect(page.getByText(/Old trip/)).toBeInTheDocument()
    expect(page.getByText(/\(left\)/)).toBeInTheDocument()
    expect(page.getByText('€12.50')).toBeInTheDocument()
    expect(page.getByText('€6.25')).toBeInTheDocument()
    expect(page.getByText(/([−-]€|€[−-])12\.30/)).toBeInTheDocument()
    expect(page.getByRole('button', { name: /Mark settled/i })).toBeInTheDocument()

    // Verify alphabetical order in By group (Flat before Me before Old trip)
    const flatEl = page.getByText('Flat')
    const meEl = page.getByText('Me')
    const oldEl = page.getByText(/Old trip/)
    expect(flatEl.compareDocumentPosition(meEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(meEl.compareDocumentPosition(oldEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // Switch to Year: By month appears, and overall balance (now) stays -€390.13
    await user.click(page.getByRole('button', { name: 'Year' }))
    expect(await page.findByText(/By month/i)).toBeInTheDocument()
    expect(page.getByText(/([−-]€|€[−-])390\.13/)).toBeInTheDocument()

    // Switch to All: overall balance (now) still stays -€390.13
    await user.click(page.getByRole('button', { name: 'All time' }))
    expect(page.getByText(/([−-]€|€[−-])390\.13/)).toBeInTheDocument()
  })

  it('calls only get_account_stats and never get_group_bills or get_group_balances', async () => {
    const { page } = renderPage()
    await page.findByText('€50.00')

    const rpcNames = mockRpc.mock.calls.map(([fn]) => fn)
    expect(rpcNames).toEqual(['get_account_stats'])
    expect(rpcNames).not.toContain('get_group_bills')
    expect(rpcNames).not.toContain('get_group_balances')
    expect(mockRpc).toHaveBeenCalledWith('get_account_stats', {
      time_zone: expect.any(String),
    })
  })

  it('never shows "Still loading full history" notice in any view', async () => {
    const user = userEvent.setup({ delay: null })
    const { page } = renderPage()
    await page.findByText('€50.00')
    expect(page.queryByText(/Still loading full history/i)).not.toBeInTheDocument()

    await user.click(page.getByRole('button', { name: 'Year' }))
    expect(page.queryByText(/Still loading full history/i)).not.toBeInTheDocument()

    await user.click(page.getByRole('button', { name: 'All time' }))
    expect(page.queryByText(/Still loading full history/i)).not.toBeInTheDocument()
  })

  it('renders empty state ("No stats yet") when all four arrays are empty', async () => {
    statsRpcResult = {
      data: { version: 1, time_zone: 'Europe/Rome', groups: [], categories: [], days: [], departed: [] },
      error: null,
    }
    const { page } = renderPage()

    expect(await page.findByText(/No stats yet/i)).toBeInTheDocument()
  })

  it('shows "Couldn\'t load your stats: ..." on RPC error', async () => {
    statsRpcResult = { data: null, error: { code: '42501', message: 'not authenticated' } }
    const { page } = renderPage()

    expect(await page.findByText(/Couldn't load your stats: not authenticated/)).toBeInTheDocument()
  })

  it('hides a departed group with 0/0 in selected month and shows it in All view', async () => {
    const user = userEvent.setup({ delay: null })
    const payload = b5AccountPayload()
    payload.departed.push({
      snapshot_id: SNAP_DORMANT,
      group_id: G_DORMANT,
      group_name: 'Summer 2025',
      left_at: '2025-09-01T10:00:00+00:00',
      balance: 0,
      balance_settled: true,
      days: [{ day: '2025-08-10', paid: 5000, consumed: 2500, categories: {} }],
    })
    statsRpcResult = { data: payload, error: null }

    const { page } = renderPage()
    await page.findByText('€50.00')

    // In Feb 2026 (month view), Summer 2025 has 0/0 -> hidden
    expect(page.queryByText(/Summer 2025/)).not.toBeInTheDocument()
    // Old trip has activity in Feb 2026 -> shown
    expect(page.getByText(/Old trip/)).toBeInTheDocument()

    // In All view, Summer 2025 appears
    await user.click(page.getByRole('button', { name: 'All time' }))
    expect(await page.findByText(/Summer 2025/)).toBeInTheDocument()
  })

  it('updates figures across period switches without firing extra get_account_stats calls', async () => {
    const user = userEvent.setup({ delay: null })
    const { page } = renderPage()
    await page.findByText('€50.00')
    expect(mockRpc).toHaveBeenCalledTimes(1)

    await user.click(page.getByRole('button', { name: 'All time' }))
    // All time share = 12.83 + 2.50 + 450.00 + 4.00 + 6.25 = 475.58
    expect(await page.findByText('€475.58')).toBeInTheDocument()

    await user.click(page.getByRole('button', { name: 'Month' }))
    expect(await page.findByText('€21.58')).toBeInTheDocument()

    await user.click(page.getByRole('button', { name: 'Year' }))
    expect(await page.findByText('€475.58')).toBeInTheDocument()

    expect(mockRpc).toHaveBeenCalledTimes(1)
  })

  it('marks an unsettled departed snapshot as settled and reloads stats', async () => {
    const user = userEvent.setup({ delay: null })
    const settledPayload = b5AccountPayload()
    settledPayload.departed[0].balance_settled = true

    mockRpc
      .mockResolvedValueOnce({ data: b5AccountPayload(), error: null })
      .mockResolvedValueOnce({ data: settledPayload, error: null })

    const { page } = renderPage()
    const markBtn = await page.findByRole('button', { name: /Mark settled/i })

    await user.click(markBtn)

    await waitFor(() => {
      expect(snapshotUpdates).toHaveLength(1)
    })
    expect(snapshotUpdates[0].payload).toEqual({ balance_settled: true })
    expect(snapshotUpdates[0].eqCalls).toContainEqual(['id', SNAP_OLD])

    // Reloads stats via get_account_stats and removes Mark settled button + updates overall balance (-377.83)
    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledTimes(2)
    })
    expect(page.queryByRole('button', { name: /Mark settled/i })).not.toBeInTheDocument()
    expect(await page.findByText(/([−-]€|€[−-])377\.83/)).toBeInTheDocument()
  })
})
