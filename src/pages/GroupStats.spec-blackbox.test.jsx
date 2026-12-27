import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import GroupStats from './GroupStats'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupStatsPayloadCache } from '../lib/statsPayloadCache'
import { setStatsPreferences } from '../lib/statsPreferences'

const { mockFrom, mockRpc, mockNavigate, mockFetchAllGroupMembers, mockFetchCategories, paramsState, yourBudgets } = vi.hoisted(() => ({
  yourBudgets: { current: null },
  mockFetchCategories: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockNavigate: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
  paramsState: { groupId: 'group-1' },
}))

vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom, rpc: mockRpc } }))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/categories', () => ({ fetchCategories: mockFetchCategories }))
vi.mock('../lib/useGroupBudgets', () => ({
  useGroupBudgets: ({ enabled }) => ({ budgets: enabled ? yourBudgets.current : null, error: null }),
}))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: paramsState.groupId }),
  useNavigate: () => mockNavigate,
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const MEMBERS = [
  { id: 'member-alice', userId: 'user-me', name: 'Alice', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-bob', userId: 'user-bob', name: 'Bob', avatarIcon: null, isGuest: false, active: true },
]
const GROUP = { id: 'group-1', name: 'Beach Trip', is_personal: false, admin_id: 'member-alice' }

const YOUR_BUDGETS = {
  groupCurrency: 'EUR',
  isMultiCurrency: false,
  rows: [{ key: 'fun', name: 'Fun', color: '#c77510', spent: 20, amount: 80, over: false }],
  hereByKey: { fun: 20 },
}

let serverStats
let serverGroup
let serverGroupBudgets
let serverGroupBudgetsError

function makeStatsPayload(extraFebBills = []) {
  return {
    version: 1,
    time_zone: 'UTC',
    days: [
      {
        day: '2026-02-01',
        bill_count: 2 + extraFebBills.length,
        total: 4500 + extraFebBills.reduce((s, b) => s + b.total, 0),
        categories: { uncategorized: 4500 },
        members: {
          'member-alice': { paid: 3500, consumed: 2250 },
          'member-bob': { paid: 1000, consumed: 2250 },
        },
        top_bills: [
          { id: 'dinner', title: 'Dinner', created_at: '2026-02-01T19:00:00+00:00', total: 3000, payer_ids: ['member-alice', 'member-bob'] },
          { id: 'super', title: 'Supermarket', created_at: '2026-02-01T09:00:00+00:00', total: 1500, payer_ids: ['member-alice'] },
          ...extraFebBills,
        ],
      },
      {
        day: '2026-03-01',
        bill_count: 1,
        total: 90000,
        categories: { uncategorized: 90000 },
        members: {
          'member-alice': { paid: 0, consumed: 45000 },
          'member-bob': { paid: 90000, consumed: 45000 },
        },
        top_bills: [{ id: 'rent', title: 'Rent', created_at: '2026-03-01T08:00:00+00:00', total: 90000, payer_ids: ['member-bob'] }],
      },
    ],
  }
}

function makeRect(width = 350, height = 250) {
  return { left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON: () => ({}) }
}

const total = () => document.querySelector('.spending-ring-amount .visually-hidden')?.textContent
const label = () => document.querySelector('.spending-ring-label')?.textContent
const note = () => document.querySelector('.spending-ring-note')?.textContent
const dots = () => within(screen.getByRole('group', { name: 'Show spending as' }))
const categoryButton = (name) => screen.getByText(name, { selector: '.stats-row-name, .stats-row-name *' }).closest('button')

function renderPage(auth = null) {
  const page = (
    <CurrencyProvider>
      <GroupStats />
    </CurrencyProvider>
  )
  return render(auth ? <AuthContext.Provider value={auth}>{page}</AuthContext.Provider> : page)
}

beforeEach(() => {
  paramsState.groupId = 'group-1'
  if (!document.getElementById('print-root')) {
    const printRoot = document.createElement('div')
    printRoot.id = 'print-root'
    document.body.appendChild(printRoot)
  }
  serverStats = makeStatsPayload()
  serverGroup = GROUP
  serverGroupBudgets = []
  serverGroupBudgetsError = null
  yourBudgets.current = null
  mockRpc.mockReset().mockImplementation(async (fn) => {
    if (fn === 'get_group_stats') return { data: serverStats, error: null }
    throw new Error(`unexpected rpc: ${fn}`)
  })
  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'groups') {
      return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: serverGroup, error: null }) }) }) }
    }
    if (table === 'group_budgets') {
      return {
        select: () => ({
          eq: () => Promise.resolve({ data: serverGroupBudgets, error: serverGroupBudgetsError }),
        }),
      }
    }
    throw new Error(`unexpected table: ${table}`)
  })
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  mockNavigate.mockReset()
  mockFetchCategories.mockReset().mockResolvedValue([])
  groupStatsPayloadCache.clear()
  localStorage.clear()
  setStatsPreferences({ defaultGranularity: 'month' })
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 1, 15, 12) })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('GroupStats — figure, labels, and tabs', () => {
  it('uses Total spent wording, shows bill count and average, and agrees across all three pictures', async () => {
    renderPage()
    await waitFor(() => expect(total()).toBe('€45.00'))

    expect(screen.getByRole('group', { name: 'Total spent, by category' })).toBeInTheDocument()
    expect(label()).toBe('Total spent')
    expect(document.querySelector('.stats-pair')?.textContent).toMatch(/2/)
    expect(document.querySelector('.stats-pair')?.textContent).toMatch(/22\.50/)

    // Pick Uncategorized -> says "of the total".
    fireEvent.click(categoryButton('Uncategorized'))
    expect(note()).toBe('100% of the total')

    // Columns shows same total.
    fireEvent.click(dots().getByRole('button', { name: 'Columns' }))
    expect(screen.getByRole('group', { name: 'Total spent, by day' })).toBeInTheDocument()
    expect(total()).toBe('€45.00')

    // Running total shows same total.
    fireEvent.click(dots().getByRole('button', { name: 'Running total' }))
    expect(screen.getByRole('group', { name: 'Total spent, running total' })).toBeInTheDocument()
    expect(total()).toBe('€45.00')
  })

  it('cycles pictures via swipe on the spending stage', async () => {
    renderPage()
    await waitFor(() => expect(total()).toBe('€45.00'))
    const stage = document.querySelector('.spending-stage')
    stage.getBoundingClientRect = () => makeRect(350, 250)

    fireEvent.pointerDown(stage, { clientX: 250, clientY: 120, pointerId: 1, isPrimary: true, button: 0 })
    fireEvent.pointerMove(stage, { clientX: 120, clientY: 120, pointerId: 1, isPrimary: true, button: 0 })
    fireEvent.pointerUp(stage, { clientX: 120, clientY: 120, pointerId: 1, isPrimary: true, button: 0 })

    expect(dots().getByRole('button', { name: 'Columns' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows People in shared groups and hides People in the personal space', async () => {
    const { unmount } = renderPage()
    await waitFor(() => expect(total()).toBe('€45.00'))
    expect(screen.getByRole('button', { name: 'People' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Bills' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Months' })).not.toBeInTheDocument()
    unmount()

    groupStatsPayloadCache.clear()
    serverGroup = { ...GROUP, is_personal: true }
    renderPage()
    await waitFor(() => expect(total()).toBe('€45.00'))
    expect(screen.queryByRole('button', { name: 'People' })).not.toBeInTheDocument()
  })

  it('shows Months tab for all time and respects thresholdsPosition hidden', async () => {
    yourBudgets.current = YOUR_BUDGETS
    setStatsPreferences({ defaultGranularity: 'all' })
    const { unmount } = renderPage({ user: { id: 'user-me' } })
    await waitFor(() => expect(total()).toBe('€945.00'))
    expect(screen.getByRole('button', { name: 'Months' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Budgets' })).toBeInTheDocument()
    unmount()

    groupStatsPayloadCache.clear()
    setStatsPreferences({ defaultGranularity: 'all', thresholdsPosition: 'hidden' })
    renderPage({ user: { id: 'user-me' } })
    await waitFor(() => expect(total()).toBe('€945.00'))
    expect(screen.queryByRole('button', { name: 'Budgets' })).not.toBeInTheDocument()
  })

  it('handles an empty period cleanly across all three pictures', async () => {
    serverStats = {
      version: 1,
      time_zone: 'UTC',
      days: [
        {
          day: '2026-01-10',
          bill_count: 1,
          total: 2000,
          categories: { uncategorized: 2000 },
          members: { 'member-alice': { paid: 2000, consumed: 2000 } },
          top_bills: [{ id: 'jan', title: 'Jan bill', created_at: '2026-01-10T10:00:00+00:00', total: 2000, payer_ids: ['member-alice'] }],
        },
      ],
    }
    renderPage()
    await waitFor(() => expect(screen.getByText('No spending in this period.')).toBeInTheDocument())

    fireEvent.click(dots().getByRole('button', { name: 'Columns' }))
    expect(screen.getByRole('group', { name: 'Total spent, by day' })).toBeInTheDocument()

    fireEvent.click(dots().getByRole('button', { name: 'Running total' }))
    expect(screen.getByRole('group', { name: 'Total spent, running total' })).toBeInTheDocument()
  })

  it('supports keyboard day stepping on Columns and period stepping on Ring', async () => {
    renderPage()
    await waitFor(() => expect(total()).toBe('€45.00'))
    const stage = document.querySelector('.spending-stage')

    fireEvent.click(dots().getByRole('button', { name: 'Columns' }))
    fireEvent.keyDown(stage, { key: 'ArrowLeft' })
    await waitFor(() => expect(label()).not.toBe('Total spent'))
    fireEvent.keyDown(stage, { key: 'Escape' })
    expect(label()).toBe('Total spent')

    fireEvent.click(dots().getByRole('button', { name: 'Ring' }))
    fireEvent.keyDown(stage, { key: 'ArrowRight' })
    expect(total()).toBe('€45.00')
  })
})
