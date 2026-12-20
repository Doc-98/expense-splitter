import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import GroupStats from './GroupStats'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupStatsPayloadCache } from '../lib/statsPayloadCache'
import { setStatsPreferences } from '../lib/statsPreferences'

const { db, mockFetchMembers, mockFetchCategories } = vi.hoisted(() => ({
  db: { tables: {} },
  mockFetchMembers: vi.fn(),
  mockFetchCategories: vi.fn(),
}))

// Generic chainable fake answering by table name; unknown tables are empty.
vi.mock('../supabaseClient', () => {
  const makeChain = (table) => {
    const rows = () => {
      const v = db.tables[table]
      return v === undefined ? [] : Array.isArray(v) ? v : [v]
    }
    const chain = new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === 'then') return (res, rej) => Promise.resolve({ data: rows(), error: null }).then(res, rej)
          if (prop === 'single' || prop === 'maybeSingle')
            return () => Promise.resolve({ data: rows()[0] ?? null, error: null })
          return () => chain
        },
      }
    )
    return chain
  }
  return {
    supabase: {
      from: (table) => makeChain(table),
      rpc: (fn) => Promise.resolve({ data: fn === 'get_group_stats' ? db.stats : null, error: null }),
      auth: {
        getUser: () => Promise.resolve({ data: { user: { id: 'user-me' } }, error: null }),
        getSession: () => Promise.resolve({ data: { session: { user: { id: 'user-me' } } }, error: null }),
      },
    },
  }
})
vi.mock('../lib/members', async (orig) => ({ ...(await orig()), fetchAllGroupMembers: mockFetchMembers }))
vi.mock('../lib/categories', async (orig) => ({ ...(await orig()), fetchCategories: mockFetchCategories }))
// Personal budgets have their own suite; here it only needs to stay separate.
vi.mock('../components/GroupBudgetsSection', () => ({
  default: () => <section>Your budgets (personal)</section>,
}))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'g1' }),
  useNavigate: () => vi.fn(),
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const MEMBERS = [
  { id: 'member-me', userId: 'user-me', name: 'Alice', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-bob', userId: 'user-bob', name: 'Bob', avatarIcon: null, isGuest: false, active: true },
]
const CATEGORIES = [{ id: 'cat-food', name: 'Food', color: '#aa0000', group_id: 'g1' }]

// Feb 2026: group total in Food is EUR 450.00, Alice (the viewer) consumed
// only 100.00 of it and Bob 350.00.
const STATS = {
  version: 1,
  time_zone: 'UTC',
  days: [
    {
      day: '2026-02-10',
      bill_count: 1,
      total: 45000,
      categories: { 'cat-food': 45000 },
      members: {
        'member-me': { paid: 45000, consumed: 10000 },
        'member-bob': { paid: 0, consumed: 35000 },
      },
      top_bills: [
        { id: 'b1', title: 'Big shop', created_at: '2026-02-10T09:00:00+00:00', total: 45000, payer_ids: ['member-me'] },
      ],
    },
  ],
}

function setup({ admin, enabled, budgets = [{ id: 'gb1', group_id: 'g1', category_id: 'cat-food', amount: 1000 }] }) {
  db.stats = STATS
  db.tables = {
    groups: {
      id: 'g1',
      name: 'Casa',
      is_personal: false,
      admin_id: admin ? 'member-me' : 'member-bob',
      group_budgets_enabled: enabled,
    },
    group_budgets: budgets,
    categories: CATEGORIES,
  }
  mockFetchMembers.mockReset().mockResolvedValue(MEMBERS)
  mockFetchCategories.mockReset().mockResolvedValue(CATEGORIES)
}

function renderPage() {
  const auth = { user: { id: 'user-me' }, session: { user: { id: 'user-me' } }, loading: false }
  return render(
    <AuthContext.Provider value={auth}>
      <CurrencyProvider>
        <GroupStats />
      </CurrencyProvider>
    </AuthContext.Provider>
  )
}

beforeEach(() => {
  if (!document.getElementById('print-root')) {
    const printRoot = document.createElement('div')
    printRoot.id = 'print-root'
    document.body.appendChild(printRoot)
  }
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-02-15T12:00:00Z') })
  groupStatsPayloadCache.clear()
  localStorage.clear()
  setStatsPreferences({ defaultGranularity: 'all' })
})
afterEach(() => vi.useRealTimers())

const heading = () => screen.queryByRole('heading', { name: 'Group budgets' }) ?? screen.queryByText('Group budgets')

describe('GroupStats -> Group budgets (black box)', () => {
  it.each([
    ['admin', true],
    ['non-admin', false],
  ])('shows "Group budgets" to the %s when enabled with at least one budget', async (_label, admin) => {
    setup({ admin, enabled: true })
    renderPage()
    expect(await screen.findByText('Group budgets')).toBeInTheDocument()
  })

  it.each([
    ['admin', true],
    ['non-admin', false],
  ])('shows nothing to the %s when group budgets are off', async (_label, admin) => {
    setup({ admin, enabled: false })
    renderPage()
    await screen.findByText('Your budgets (personal)')
    await screen.findByRole('link', { name: 'Big shop' })
    expect(heading()).not.toBeInTheDocument()
  })

  it('shows nothing when enabled but no budget exists yet', async () => {
    setup({ admin: true, enabled: true, budgets: [] })
    renderPage()
    await screen.findByRole('link', { name: 'Big shop' })
    expect(heading()).not.toBeInTheDocument()
  })

  it('keeps personal "Your budgets" separate from "Group budgets"', async () => {
    setup({ admin: false, enabled: true })
    renderPage()
    await screen.findByText('Group budgets')
    expect(screen.getByText('Your budgets (personal)')).toBeInTheDocument()
  })

  it("measures progress against the group's total (450), not the viewer's share (100)", async () => {
    setup({ admin: false, enabled: true })
    renderPage()
    const title = await screen.findByText('Group budgets')
    const section = title.closest('section') ?? title.parentElement
    await waitFor(() => expect(section.textContent).toMatch(/450([.,]00)?/))
    expect(section.textContent).not.toMatch(/(^|[^\d.,])100[.,]00(?!\d)\s*(\/|of)/i)
    // Spent 450 against a 1000 limit: not flagged as over.
    expect(within(section).queryByText(/over/i)).not.toBeInTheDocument()
  })

  it('shows the group total against a limit the viewer share alone would not exceed', async () => {
    setup({
      admin: false,
      enabled: true,
      budgets: [{ id: 'gb1', group_id: 'g1', category_id: 'cat-food', amount: 300 }],
    })
    renderPage()
    const title = await screen.findByText('Group budgets')
    const section = title.closest('section') ?? title.parentElement
    await waitFor(() => expect(section.textContent).toMatch(/450[.,]00\s*\/\s*\D*300[.,]00/))
    expect(section.textContent).not.toMatch(/100[.,]00\s*\/\s*\D*300/)
  })
})
