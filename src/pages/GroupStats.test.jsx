import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupStats from './GroupStats'
import GroupGraphs from './GroupGraphs'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { deviceTimeZone } from '../lib/statsApi'
import { setStatsPreferences } from '../lib/statsPreferences'

// Group Stats and Group Graphs each load one get_group_stats payload
// (per-day aggregates in cents) and paint from groupStatsPayloadCache while
// they revalidate; neither ever asks for the bill lists. Bill titles are
// found as Stats' "Biggest bills" links (the printable recap repeats them as
// plain text).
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
// Loads its own data and has its own suite (GroupBudgetsSection.test.jsx);
// here it only matters where the page puts what it finds.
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
  setStatsPreferences({ defaultGranularity: 'all' })
})

function fillStatsCache(payload = serverStats) {
  groupStatsPayloadCache.set(statsCacheKey('group-1', deviceTimeZone()), {
    payload,
    members: MEMBERS,
    categories: [],
    groupName: GROUP.name,
    isPersonal: false,
  })
}

function renderPage(Page, auth = null) {
  const page = (
    <CurrencyProvider>
      <Page />
    </CurrencyProvider>
  )
  return render(auth ? <AuthContext.Provider value={auth}>{page}</AuthContext.Provider> : page)
}

const total = () => document.querySelector('.spending-ring-amount .visually-hidden')?.textContent
const pair = (words) => within(document.querySelector('.stats-pair')).getByText(words).parentElement
// The tabs are there as soon as the figures are.
const openTab = async (name) => fireEvent.click(await screen.findByRole('button', { name }))
const tabNames = () => [...document.querySelectorAll('.stats-detail .stats-tabs .tab')].map((t) => t.textContent)
async function showPeriod(user, kind, choice) {
  await user.click(screen.getByRole('button', { name: /Change period/ }))
  const sheet = within(screen.getByRole('dialog', { name: 'Show me' }))
  await user.click(sheet.getByRole('button', { name: kind }))
  if (choice) await user.click(sheet.getByRole('button', { name: choice }))
}

describe('Group Stats', () => {
  it('shows the stats on its very first render when this page was open before', () => {
    fillStatsCache()
    renderPage(GroupStats)
    // No findBy/await: painted from the cache before any request resolves.
    expect(total()).toBe('€945.00')
    fireEvent.click(screen.getByRole('button', { name: 'Bills' }))
    expect(screen.getByRole('link', { name: 'Rent' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Dinner' })).toBeInTheDocument()
  })

  it('loads everything in one get_group_stats call with the device time zone, never the bill lists', async () => {
    fillStatsCache()
    renderPage(GroupStats)
    await waitFor(() => expect(statsRequests()).toHaveLength(1))
    expect(statsRequests()[0]).toEqual({ target_group_id: 'group-1', time_zone: deviceTimeZone() })
    await waitFor(() => expect(mockFetchAllGroupMembers).toHaveBeenCalled())
    await openTab('Bills')
    expect(screen.getByRole('link', { name: 'Rent' })).toBeInTheDocument()
    expect(mockRpc.mock.calls.map(([fn]) => fn)).toEqual(['get_group_stats'])
  })

  it('picks up changes made since the cache was filled', async () => {
    fillStatsCache()
    serverStats = makeStatsPayload([
      { id: 'pizza', title: 'Pizza night', created_at: '2026-02-01T20:00:00+00:00', total: 2500, payer_ids: ['member-bob'] },
    ])
    renderPage(GroupStats)
    await openTab('Bills')
    expect(await screen.findByRole('link', { name: 'Pizza night' })).toBeInTheDocument()
  })

  it('with nothing cached, shows the skeleton for one round trip, then the figures and no history notice', async () => {
    renderPage(GroupStats)
    expect(screen.getByText('Loading stats…')).toBeInTheDocument()
    await openTab('Bills')
    expect(await screen.findByRole('link', { name: 'Rent' })).toBeInTheDocument()
    expect(screen.queryByText(/Still loading this group's full history/)).not.toBeInTheDocument()
    expect(statsRequests()).toHaveLength(1)
  })

  describe('with a fixed month', () => {
    beforeEach(() => {
  paramsState.groupId = 'group-1'
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 1, 15, 12) })
      setStatsPreferences({ defaultGranularity: 'month' })
    })
    afterEach(() => vi.useRealTimers())

    it('sums the days inside the month: total, bills, average, and who fronted what', async () => {
      renderPage(GroupStats)
      await openTab('Bills')
      expect(await screen.findByRole('link', { name: 'Dinner' })).toBeInTheDocument()
      expect(total()).toBe('€45.00')
      expect(pair('bills')).toHaveTextContent('2')
      expect(pair('average bill')).toHaveTextContent('€22.50')
      await openTab('People')
      const row = screen.getByText('Alice', { selector: '.stats-row-name' }).closest('.stats-row')
      expect(within(row).getByText('€35.00')).toBeInTheDocument()
      expect(within(row).getByText('€22.50')).toBeInTheDocument()
      // March's bill is outside February.
      await openTab('Bills')
      expect(screen.queryByRole('link', { name: 'Rent' })).not.toBeInTheDocument()
    })

    it('switches between month, year and all time client-side, with no further get_group_stats call and no history notice', async () => {
      const user = userEvent.setup({ delay: null, advanceTimers: () => {} })
      renderPage(GroupStats)
      await openTab('Bills')
      expect(await screen.findByRole('link', { name: 'Dinner' })).toBeInTheDocument()
      expect(screen.queryByText(/Still loading/)).not.toBeInTheDocument()

      await showPeriod(user, 'Year', '2026')
      expect(await screen.findByRole('link', { name: 'Rent' })).toBeInTheDocument()
      expect(total()).toBe('€945.00')
      expect(screen.queryByText(/Still loading/)).not.toBeInTheDocument()

      await showPeriod(user, 'All time')
      expect(total()).toBe('€945.00')
      await showPeriod(user, 'Month', 'Feb')
      expect(total()).toBe('€45.00')

      expect(statsRequests()).toHaveLength(1)
    })

    it('marks guests and members who left in the list of people', async () => {
      mockFetchAllGroupMembers.mockResolvedValue([
        ...MEMBERS,
        { id: 'member-gi', userId: null, name: 'Gianna', avatarIcon: null, isGuest: true, active: true },
        { id: 'member-c', userId: 'user-c', name: 'Carla', avatarIcon: null, isGuest: false, active: false },
      ])
      serverStats = makeStatsPayload()
      serverStats.days[0].members['member-gi'] = { paid: 0, consumed: 533 }
      serverStats.days[0].members['member-c'] = { paid: 0, consumed: 1000 }
      renderPage(GroupStats)
      await openTab('People')
      const list = within(document.querySelector('.stats-panel'))
      await waitFor(() => expect(list.getByText(/Gianna/).closest('.stats-row')).toHaveTextContent(/guest/i))
      expect(list.getByText(/Carla/).closest('.stats-row')).toHaveTextContent(/left/i)
    })

    it('has no People tab in a personal group but keeps the biggest bills', async () => {
      mockFrom.mockImplementation(() => ({
        select: () => ({
          eq: () => ({ single: () => Promise.resolve({ data: { ...GROUP, is_personal: true }, error: null }) }),
        }),
      }))
      renderPage(GroupStats)
      await openTab('Bills')
      expect(await screen.findByRole('link', { name: 'Dinner' })).toBeInTheDocument()
      await waitFor(() => expect(tabNames()).toEqual(['Categories', 'Bills']))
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

  it('has a Budgets tab for your own budgets, unless there are none or Settings → Layout hides them', async () => {
    fillStatsCache()
    yourBudgets.current = YOUR_BUDGETS
    setStatsPreferences({ budgetPeriod: 'week' })
    const { unmount } = renderPage(GroupStats)
    await openTab('Budgets')
    expect(screen.getByRole('heading', { name: 'Your budgets' })).toBeInTheDocument()
    expect(screen.getByText(/Your own share this week, across all your groups/)).toBeInTheDocument()
    unmount()

    setStatsPreferences({ thresholdsPosition: 'hidden' })
    const hidden = renderPage(GroupStats)
    expect(tabNames()).toEqual(['Categories', 'People', 'Months', 'Bills'])
    hidden.unmount()

    setStatsPreferences({ thresholdsPosition: 'top' })
    yourBudgets.current = null
    renderPage(GroupStats)
    expect(tabNames()).not.toContain('Budgets')
  })

  it('draws a refund as nothing at all: no arc in the ring, and a month bar of 0% width', () => {
    groupStatsPayloadCache.set(statsCacheKey('group-1', deviceTimeZone()), {
      groupName: 'Beach Trip',
      isPersonal: false,
      members: MEMBERS,
      categories: [{ id: 'groceries', name: 'Groceries', color: '#4B5E99' }],
      payload: {
        version: 1,
        time_zone: deviceTimeZone(),
        days: [
          {
            day: '2026-02-05',
            bill_count: 1,
            total: -500,
            categories: { groceries: -500 },
            members: { m1: { paid: -500, consumed: -500 } },
            top_bills: [{ id: 'b-ref', title: 'Refund', created_at: '2026-02-05T10:00:00+00:00', total: -500, payer_ids: ['m1'] }],
          },
        ],
      },
    })
    setStatsPreferences({ defaultGranularity: 'all', thresholdsPosition: 'hidden' })
    const { container } = renderPage(GroupStats)
    for (const arc of container.querySelectorAll('.spending-ring-arc')) expect(arc.style.strokeDasharray).toMatch(/^0[ ,]/)
    fireEvent.click(screen.getByRole('button', { name: 'Months' }))
    const fills = Array.from(container.querySelectorAll('.stats-bar-fill'))
    expect(fills.length).toBeGreaterThanOrEqual(1)
    for (const fill of fills) {
      expect(fill.style.width).toBe('0%')
    }
  })

  describe('shared group budgets', () => {
    const CATEGORIES = [{ id: 'cat-food', name: 'Food', color: '#aa0000', group_id: 'group-1' }]
    const AUTH = { user: { id: 'user-me' }, session: { user: { id: 'user-me' } }, loading: false }
    // Feb 2026: group total in Food is EUR 450.00, Alice (the viewer) consumed
    // only 100.00 of it and Bob 350.00.
    const BUDGET_STATS = {
      version: 1,
      time_zone: 'UTC',
      days: [
        {
          day: '2026-02-10',
          bill_count: 1,
          total: 45000,
          categories: { 'cat-food': 45000 },
          members: {
            'member-alice': { paid: 45000, consumed: 10000 },
            'member-bob': { paid: 0, consumed: 35000 },
          },
          top_bills: [
            { id: 'b1', title: 'Big shop', created_at: '2026-02-10T09:00:00+00:00', total: 45000, payer_ids: ['member-alice'] },
          ],
        },
      ],
    }

    // On screen once the Budgets tab, if there is one, is open.
    async function openBudgets() {
      // The categories are in the same response as the budgets' own data.
      await screen.findByRole('button', { name: /^Food/ })
      const tab = screen.queryByRole('button', { name: 'Budgets' })
      if (tab) fireEvent.click(tab)
    }
    const heading = () => screen.queryByRole('heading', { name: 'Group budgets' })

    function setupSharedBudgets({
      admin,
      enabled,
      budgets = [{ id: 'gb1', group_id: 'group-1', category_id: 'cat-food', amount: 1000 }],
      budgetsError = null,
    }) {
      serverStats = BUDGET_STATS
      serverGroup = {
        id: 'group-1',
        name: 'Casa',
        is_personal: false,
        admin_id: admin ? 'member-alice' : 'member-bob',
        group_budgets_enabled: enabled,
      }
      serverGroupBudgets = budgets
      serverGroupBudgetsError = budgetsError
      mockFetchCategories.mockResolvedValue(CATEGORIES)
    }

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-02-15T12:00:00Z') })
      setStatsPreferences({ defaultGranularity: 'all' })
    })
    afterEach(() => vi.useRealTimers())

    it.each([
      ['admin', true],
      ['non-admin', false],
    ])('shows "Group budgets" to the %s when enabled with at least one budget', async (_label, admin) => {
      setupSharedBudgets({ admin, enabled: true })
      renderPage(GroupStats, AUTH)
      await openTab('Budgets')
      expect(await screen.findByText('Group budgets')).toBeInTheDocument()
    })

    it.each([
      ['admin', true],
      ['non-admin', false],
    ])('shows nothing to the %s when group budgets are off', async (_label, admin) => {
      setupSharedBudgets({ admin, enabled: false })
      yourBudgets.current = YOUR_BUDGETS
      renderPage(GroupStats, AUTH)
      await openBudgets()
      expect(screen.getByRole('heading', { name: 'Your budgets' })).toBeInTheDocument()
      expect(heading()).not.toBeInTheDocument()
    })

    it('shows nothing when enabled but no budget exists yet', async () => {
      setupSharedBudgets({ admin: true, enabled: true, budgets: [] })
      renderPage(GroupStats, AUTH)
      await openBudgets()
      expect(heading()).not.toBeInTheDocument()
    })

    it('keeps personal "Your budgets" separate from "Group budgets"', async () => {
      setupSharedBudgets({ admin: false, enabled: true })
      yourBudgets.current = YOUR_BUDGETS
      renderPage(GroupStats, AUTH)
      await openTab('Budgets')
      await screen.findByText('Group budgets')
      expect(screen.getByText(/Your budgets/)).toBeInTheDocument()
    })

    it("measures progress against the group's total (450), not the viewer's share (100)", async () => {
      setupSharedBudgets({ admin: false, enabled: true })
      renderPage(GroupStats, AUTH)
      await openTab('Budgets')
      const title = await screen.findByText('Group budgets')
      const section = title.closest('section') ?? title.parentElement
      await waitFor(() => expect(section.textContent).toMatch(/450([.,]00)?/))
      expect(section.textContent).not.toMatch(/(^|[^\d.,])100[.,]00(?!\d)\s*(\/|of)/i)
      // Spent 450 against a 1000 limit: not flagged as over.
      expect(within(section).queryByText(/over/i)).not.toBeInTheDocument()
    })

    it('shows the group total against a limit the viewer share alone would not exceed', async () => {
      setupSharedBudgets({
        admin: false,
        enabled: true,
        budgets: [{ id: 'gb1', group_id: 'group-1', category_id: 'cat-food', amount: 300 }],
      })
      renderPage(GroupStats, AUTH)
      await openTab('Budgets')
      const title = await screen.findByText('Group budgets')
      const section = title.closest('section') ?? title.parentElement
      await waitFor(() => expect(section.textContent).toMatch(/450[.,]00\s*of\s*\D*300[.,]00/))
      expect(section.textContent).not.toMatch(/100[.,]00\s*of\s*\D*300/)
    })

    it('logs a warning and hides Group budgets when fetching group budgets fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      setupSharedBudgets({ admin: true, enabled: true, budgetsError: { message: 'rls boom' } })
      renderPage(GroupStats, AUTH)
      await openBudgets()
      expect(heading()).not.toBeInTheDocument()
      expect(warn).toHaveBeenCalledWith('Could not load group budgets:', expect.any(Error))
      warn.mockRestore()
    })
  })

  it('ignores a slow response from a previous group after switching groups', async () => {
    let resolveSlowStats
    const slowPromise = new Promise((resolve) => {
      resolveSlowStats = resolve
    })
    mockRpc.mockImplementation((_fn, args) => {
      if (args.target_group_id === 'group-1') return slowPromise
      return Promise.resolve({
        data: {
          version: 1,
          time_zone: deviceTimeZone(),
          days: [
            {
              day: '2026-02-05',
              bill_count: 1,
              total: 7700,
              categories: {},
              members: { 'member-alice': { paid: 7700, consumed: 7700 } },
              top_bills: [{ id: 'b2', title: 'Group Two Bill', created_at: '2026-02-05T12:00:00+00:00', total: 7700, payer_ids: ['member-alice'] }],
            },
          ],
        },
        error: null,
      })
    })

    const { rerender } = renderPage(GroupStats)
    paramsState.groupId = 'group-2'
    rerender(
      <CurrencyProvider>
        <GroupStats />
      </CurrencyProvider>
    )

    await openTab('Bills')
    expect(await screen.findByRole('link', { name: 'Group Two Bill' })).toBeInTheDocument()

    // Now resolve the stale group-1 response — must NOT overwrite group-2 on screen.
    resolveSlowStats({ data: makeStatsPayload(), error: null })
    await waitFor(() => expect(screen.getByRole('link', { name: 'Group Two Bill' })).toBeInTheDocument())
    expect(screen.queryByRole('link', { name: 'Dinner' })).not.toBeInTheDocument()
  })
})

describe('Group Graphs', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 1, 15, 12) }))
  afterEach(() => vi.useRealTimers())

  it('skips its loading state when Group Stats has already filled the cache', () => {
    fillStatsCache()
    renderPage(GroupGraphs)
    expect(screen.queryByText('Loading graphs…')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Graphs — Beach Trip' })).toBeInTheDocument()
    expect(document.querySelector('.graphs-period-total')).toHaveTextContent('€945.00')
  })

  it('refreshes with one get_group_stats call and never asks for the bill lists', async () => {
    fillStatsCache()
    renderPage(GroupGraphs)
    await waitFor(() => expect(statsRequests()).toHaveLength(1))
    expect(statsRequests()[0]).toEqual({ target_group_id: 'group-1', time_zone: deviceTimeZone() })
    expect(mockRpc.mock.calls.map(([fn]) => fn)).toEqual(['get_group_stats'])
  })

  it('picks up changes made since the cache was filled and keeps the shared cache entry whole', async () => {
    fillStatsCache()
    serverStats = makeStatsPayload()
    serverStats.days[1].total = 100000
    renderPage(GroupGraphs)
    await waitFor(() => expect(document.querySelector('.graphs-period-total')).toHaveTextContent('€1045.00'))
    const entry = groupStatsPayloadCache.get(statsCacheKey('group-1', deviceTimeZone()))
    expect(entry.payload.days[1].total).toBe(100000)
    expect(entry.members).toEqual(MEMBERS)
  })

  it('with nothing cached, shows its loading state and then the charts, with no history notice', async () => {
    renderPage(GroupGraphs)
    expect(screen.getByText('Loading graphs…')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Graphs — Beach Trip' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Loading graphs…')).not.toBeInTheDocument())
    expect(screen.queryByText(/full history/)).not.toBeInTheDocument()
    expect(statsRequests()).toHaveLength(1)
  })

  describe('by category', () => {
    beforeEach(() => {
  paramsState.groupId = 'group-1'
      mockFetchCategories.mockResolvedValue([{ id: 'cat-food', name: 'Food', color: '#534195' }])
      serverStats = makeStatsPayload()
      serverStats.days[0].categories = { 'cat-food': 3000, uncategorized: 1500 }
    })
    const total = () => document.querySelector('.graphs-period-total')

    it('names the pie slices from the categories, and Uncategorized for the rest', async () => {
      renderPage(GroupGraphs)
      await waitFor(() => expect(total()).toHaveTextContent('€945.00 total'))
      expect(screen.getAllByRole('button', { name: /^Food: €30\.00/ }).length).toBeGreaterThan(0)
      expect(screen.getAllByRole('button', { name: /^Uncategorized: €915\.00/ }).length).toBeGreaterThan(0)
    })

    it('filters the line by category and by Uncategorized', async () => {
      const user = userEvent.setup({ delay: null, advanceTimers: () => {} })
      renderPage(GroupGraphs)
      await waitFor(() => expect(total()).toHaveTextContent('€945.00'))
      await user.selectOptions(screen.getByLabelText('Category'), 'cat-food')
      expect(total()).toHaveTextContent('€30.00 Food spent this period')
      await user.selectOptions(screen.getByLabelText('Category'), 'uncategorized')
      expect(total()).toHaveTextContent('€915.00 Uncategorized spent this period')
    })
  })

  it('sums cents per day before converting, so two €3.33 days make €6.66', async () => {
    serverStats = { ...makeStatsPayload(), days: [
      { day: '2026-02-01', bill_count: 1, total: 333, categories: {}, members: {}, top_bills: [] },
      { day: '2026-02-02', bill_count: 1, total: 333, categories: {}, members: {}, top_bills: [] },
    ] }
    renderPage(GroupGraphs)
    await waitFor(() => expect(document.querySelector('.graphs-period-total')).toHaveTextContent('€6.66 total'))
  })

  it('does not use a payload cached for another time zone', () => {
    groupStatsPayloadCache.set(statsCacheKey('group-1', 'Not/AZone'), { payload: serverStats, members: MEMBERS, categories: [], groupName: 'x' })
    renderPage(GroupGraphs)
    expect(screen.getByText('Loading graphs…')).toBeInTheDocument()
  })

  it('goes home with a notice when the group is gone (null payload)', async () => {
    serverStats = null
    renderPage(GroupGraphs)
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/', { state: { notice: 'This group is no longer available.' } })
    )
  })

  it('shows a load error', async () => {
    mockRpc.mockImplementation(async () => ({ data: null, error: { message: 'boom' } }))
    renderPage(GroupGraphs)
    expect(await screen.findByText(/boom/)).toBeInTheDocument()
  })
})
