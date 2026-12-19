import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupStats from './GroupStats'
import GroupGraphs from './GroupGraphs'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupStatsCache } from '../lib/groupStatsCache'
import { groupStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { deviceTimeZone } from '../lib/statsApi'
import { groupStatsSnapshotFromGroupView } from '../lib/groupStatsSnapshot'
import { setStatsPreferences } from '../lib/statsPreferences'

// Group Stats loads one get_group_stats payload (per-day aggregates in
// cents) and paints from groupStatsPayloadCache while it revalidates. Group
// Graphs still paints from groupStatsCache (which the group page fills — see
// groupStatsSnapshot.js) and refreshes through get_group_bills. Bill titles
// are found as Stats' "Biggest bills" links (the printable recap repeats
// them as plain text).
const { mockFrom, mockRpc, mockNavigate, mockFetchAllGroupMembers } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockNavigate: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom, rpc: mockRpc } }))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../lib/categories', () => ({ fetchCategories: () => Promise.resolve([]) }))
// Loads its own data and has its own suite (GroupBudgetsSection.test.jsx);
// here it only matters where the page puts it.
vi.mock('../components/GroupBudgetsSection', () => ({
  default: ({ budgetPeriod }) => <section>Your budgets ({budgetPeriod})</section>,
}))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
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

function makeBill(id, title, createdAt, price) {
  return {
    id,
    group_id: 'group-1',
    title,
    created_at: createdAt,
    paid_by: 'member-alice',
    category_id: null,
    items: [
      {
        id: `${id}-item`,
        total_price: price,
        category_id: null,
        item_shares: [
          { member_id: 'member-alice', shares: 1 },
          { member_id: 'member-bob', shares: 1 },
        ],
      },
    ],
    bill_payers: [],
  }
}

// One bill this month, one from years ago — outside the recent window a
// first visit fetches before the rest of the history.
const RECENT = makeBill('bill-recent', 'Groceries', new Date().toISOString(), '40.00')
const OLD = makeBill('bill-old', 'Old ski trip', '2019-02-01T10:00:00+00:00', '300.00')
let serverBills
let serverStats

// What get_group_stats returns (integer cents): Feb 2026 has two bills
// (€45.00), March one (€900.00) fronted entirely by Bob.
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

function statsRequests() {
  return mockRpc.mock.calls.filter(([fn]) => fn === 'get_group_stats').map(([, args]) => args)
}

function billRequests() {
  return mockRpc.mock.calls.filter(([fn]) => fn === 'get_group_bills').map(([, args]) => args)
}

beforeEach(() => {
  if (!document.getElementById('print-root')) {
    const printRoot = document.createElement('div')
    printRoot.id = 'print-root'
    document.body.appendChild(printRoot)
  }
  serverBills = [RECENT, OLD]
  serverStats = makeStatsPayload()
  mockRpc.mockReset().mockImplementation(async (fn, args) => {
    if (fn === 'get_group_stats') return { data: serverStats, error: null }
    if (fn !== 'get_group_bills') throw new Error(`unexpected rpc: ${fn}`)
    const since = args.since ? new Date(args.since) : null
    return { data: serverBills.filter((b) => !since || new Date(b.created_at) >= since), error: null }
  })
  mockFrom.mockReset().mockImplementation((table) => {
    if (table !== 'groups') throw new Error(`unexpected table: ${table}`)
    return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: GROUP, error: null }) }) }) }
  })
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  mockNavigate.mockReset()
  groupStatsCache.clear()
  groupStatsPayloadCache.clear()
  localStorage.clear()
  setStatsPreferences({ defaultGranularity: 'all' })
})

// What the group page leaves in the cache once its bill list has loaded.
function fillCacheLikeTheGroupPage(bills = [RECENT, OLD]) {
  groupStatsCache.set('group-1', groupStatsSnapshotFromGroupView({ group: GROUP, allMembers: MEMBERS, categories: [], bills }))
}

function fillStatsCache(payload = serverStats) {
  groupStatsPayloadCache.set(statsCacheKey('group-1', deviceTimeZone()), {
    payload,
    members: MEMBERS,
    categories: [],
    groupName: GROUP.name,
    isPersonal: false,
  })
}

function renderPage(Page) {
  return render(
    <CurrencyProvider>
      <Page />
    </CurrencyProvider>
  )
}

describe('Group Stats', () => {
  it('shows the stats on its very first render when this page was open before', () => {
    fillStatsCache()
    renderPage(GroupStats)
    // No findBy/await: painted from the cache before any request resolves.
    expect(screen.getByRole('link', { name: 'Rent' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Dinner' })).toBeInTheDocument()
  })

  it('loads everything in one get_group_stats call with the device time zone, never the bill lists', async () => {
    fillStatsCache()
    renderPage(GroupStats)
    await waitFor(() => expect(statsRequests()).toHaveLength(1))
    expect(statsRequests()[0]).toEqual({ target_group_id: 'group-1', time_zone: deviceTimeZone() })
    await waitFor(() => expect(mockFetchAllGroupMembers).toHaveBeenCalled())
    expect(screen.getByRole('link', { name: 'Rent' })).toBeInTheDocument()
    expect(mockRpc.mock.calls.map(([fn]) => fn)).toEqual(['get_group_stats'])
  })

  it('picks up changes made since the cache was filled', async () => {
    fillStatsCache()
    serverStats = makeStatsPayload([
      { id: 'pizza', title: 'Pizza night', created_at: '2026-02-01T20:00:00+00:00', total: 2500, payer_ids: ['member-bob'] },
    ])
    renderPage(GroupStats)
    expect(await screen.findByRole('link', { name: 'Pizza night' })).toBeInTheDocument()
  })

  it('with nothing cached, shows the skeleton for one round trip, then the figures and no history notice', async () => {
    renderPage(GroupStats)
    expect(screen.getByText('Loading stats…')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Rent' })).toBeInTheDocument()
    expect(screen.queryByText(/Still loading this group's full history/)).not.toBeInTheDocument()
    expect(statsRequests()).toHaveLength(1)
  })

  describe('with a fixed month', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 1, 15, 12) })
      setStatsPreferences({ defaultGranularity: 'month' })
    })
    afterEach(() => vi.useRealTimers())

    it('sums the days inside the month: total, bills, average, and who fronted what', async () => {
      renderPage(GroupStats)
      expect(await screen.findByRole('link', { name: 'Dinner' })).toBeInTheDocument()
      const summary = document.querySelector('.stats-summary')
      expect(within(summary).getByText('€45.00')).toBeInTheDocument()
      expect(within(summary).getByText('2', { selector: '.stats-summary-value' })).toBeInTheDocument()
      expect(within(summary).getByText('€22.50')).toBeInTheDocument()
      const row = within(document.querySelector('.stats-table')).getByRole('cell', { name: 'Alice' }).closest('tr')
      expect(within(row).getByText('€35.00')).toBeInTheDocument()
      expect(within(row).getByText('€22.50')).toBeInTheDocument()
      // March's bill is outside February.
      expect(screen.queryByRole('link', { name: 'Rent' })).not.toBeInTheDocument()
    })

    it('switches between month, year and all time client-side, with no further get_group_stats call and no history notice', async () => {
      const user = userEvent.setup({ delay: null, advanceTimers: () => {} })
      renderPage(GroupStats)
      expect(await screen.findByRole('link', { name: 'Dinner' })).toBeInTheDocument()
      expect(screen.queryByText(/Still loading/)).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Year' }))
      expect(await screen.findByRole('link', { name: 'Rent' })).toBeInTheDocument()
      expect(within(document.querySelector('.stats-summary')).getByText('€945.00')).toBeInTheDocument()
      expect(screen.queryByText(/Still loading/)).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'All time' }))
      expect(within(document.querySelector('.stats-summary')).getByText('€945.00')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Month' }))
      expect(within(document.querySelector('.stats-summary')).getByText('€45.00')).toBeInTheDocument()

      expect(statsRequests()).toHaveLength(1)
    })

    it('marks guests and members who left in the by-person table', async () => {
      mockFetchAllGroupMembers.mockResolvedValue([
        ...MEMBERS,
        { id: 'member-gi', userId: null, name: 'Gianna', avatarIcon: null, isGuest: true, active: true },
        { id: 'member-c', userId: 'user-c', name: 'Carla', avatarIcon: null, isGuest: false, active: false },
      ])
      serverStats = makeStatsPayload()
      serverStats.days[0].members['member-gi'] = { paid: 0, consumed: 533 }
      serverStats.days[0].members['member-c'] = { paid: 0, consumed: 1000 }
      renderPage(GroupStats)
      const table = await waitFor(() => {
        const t = document.querySelector('.stats-table')
        expect(t).toBeInTheDocument()
        return t
      })
      await waitFor(() => expect(within(table).getByText(/Gianna/).closest('tr')).toHaveTextContent(/guest/i))
      expect(within(table).getByText(/Carla/).closest('tr')).toHaveTextContent(/left/i)
    })

    it('hides the by-person table for a personal group but keeps the biggest bills', async () => {
      mockFrom.mockImplementation(() => ({
        select: () => ({
          eq: () => ({ single: () => Promise.resolve({ data: { ...GROUP, is_personal: true }, error: null }) }),
        }),
      }))
      const { container } = renderPage(GroupStats)
      expect(await screen.findByRole('link', { name: 'Dinner' })).toBeInTheDocument()
      // The printable recap (in #print-root) is outside the rendered container.
      await waitFor(() => expect(within(container).queryByRole('heading', { name: 'By person' })).not.toBeInTheDocument())
    })
  })

  it('goes home with a notice when the group is gone (null payload)', async () => {
    serverStats = null
    renderPage(GroupStats)
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/', { state: { notice: 'This group is no longer available.' } })
    )
  })

  it('shows a load error instead of empty figures', async () => {
    mockRpc.mockImplementation(async () => ({ data: null, error: { message: 'boom' } }))
    renderPage(GroupStats)
    expect(await screen.findByText(/Couldn't load stats/)).toBeInTheDocument()
  })

  it('puts your budgets where Settings → Layout says, or leaves them out', () => {
    fillStatsCache()
    setStatsPreferences({ thresholdsPosition: 'bottom', budgetPeriod: 'week' })
    const { unmount } = renderPage(GroupStats)
    const budgets = screen.getByText('Your budgets (week)')
    const biggestBill = screen.getByRole('link', { name: 'Rent' })
    expect(biggestBill.compareDocumentPosition(budgets) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    unmount()

    setStatsPreferences({ thresholdsPosition: 'hidden' })
    renderPage(GroupStats)
    expect(screen.queryByText(/Your budgets/)).not.toBeInTheDocument()
  })
})

describe('Group Graphs', () => {
  it("skips its loading state when the group page has already filled the cache", () => {
    fillCacheLikeTheGroupPage()
    renderPage(GroupGraphs)
    expect(screen.queryByText('Loading graphs…')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Graphs — Beach Trip' })).toBeInTheDocument()
  })

  it('refreshes the complete list in one request', async () => {
    fillCacheLikeTheGroupPage()
    renderPage(GroupGraphs)
    await waitFor(() => expect(billRequests()).toHaveLength(1))
    expect(billRequests()[0]).toEqual({ target_group_id: 'group-1' })
  })

  it('with nothing cached, shows its loading state and then the charts', async () => {
    renderPage(GroupGraphs)
    expect(screen.getByText('Loading graphs…')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Graphs — Beach Trip' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Loading graphs…')).not.toBeInTheDocument())
    await waitFor(() => expect(billRequests()).toHaveLength(2))
  })
})
