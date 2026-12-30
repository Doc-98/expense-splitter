import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import GroupSettings from './GroupSettings'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { setSettingsLook } from '../lib/settingsLook'
import { groupBudgetsCache } from '../lib/groupBudgetsCache'
import { groupRosterCache } from '../lib/groupRosterCache'
import { groupCategoriesCache } from '../lib/groupCategoriesCache'
import { groupSubscriptionsCache } from '../lib/groupSubscriptionsCache'
import { clearGroupCurrencyCache } from '../lib/groupCurrencyCache'
import { accountStatsPayloadCache } from '../lib/statsPayloadCache'

const {
  db,
  rpcCalls,
  writes,
  mockFetchMembers,
  mockFetchGroupRosterData,
  mockFetchGroupSubscriptionsData,
  mockFetchCategories,
  mockFetchGroupRole,
  mockSnapshotAndRemoveMember,
  mockSetMemberAvatar,
  mockAddGuest,
  mockSetGuestActive,
  mockRenameGuest,
  mockRequestClaimLink,
  mockDeleteGuestPermanently,
  mockFetchGroupBudgets,
  mockSaveGroupBudget,
  mockDeleteGroupBudget,
  mockSetGroupBudgetsEnabled,
} = vi.hoisted(() => ({
  db: { tables: {}, rpc: {}, errors: {} },
  rpcCalls: [],
  writes: [],
  mockFetchMembers: vi.fn(),
  mockFetchGroupRosterData: vi.fn(),
  mockFetchGroupSubscriptionsData: vi.fn(),
  mockFetchCategories: vi.fn(),
  mockFetchGroupRole: vi.fn(),
  mockSnapshotAndRemoveMember: vi.fn(),
  mockSetMemberAvatar: vi.fn(),
  mockAddGuest: vi.fn(),
  mockSetGuestActive: vi.fn(),
  mockRenameGuest: vi.fn(),
  mockRequestClaimLink: vi.fn(),
  mockDeleteGuestPermanently: vi.fn(),
  mockFetchGroupBudgets: vi.fn(),
  mockSaveGroupBudget: vi.fn(),
  mockDeleteGroupBudget: vi.fn(),
  mockSetGroupBudgetsEnabled: vi.fn(),
}))

vi.mock('../supabaseClient', () => {
  const makeChain = (table) => {
    const raw = () => db.tables[table]
    const err = () => db.errors[table] ?? null
    const rows = () => {
      const v = raw()
      return v === undefined ? [] : Array.isArray(v) ? v : v === null ? [] : [v]
    }
    const chain = new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === 'then') {
            return (res, rej) => {
              const v = raw()
              const error = err()
              const data = error ? null : v === undefined ? [] : v
              return Promise.resolve({ data, error }).then(res, rej)
            }
          }
          if (prop === 'single' || prop === 'maybeSingle') {
            return () => {
              const error = err()
              return Promise.resolve({ data: error ? null : (rows()[0] ?? null), error })
            }
          }
          if (['insert', 'upsert', 'update', 'delete'].includes(prop)) {
            return (...args) => {
              writes.push({ table, method: prop, args })
              return chain
            }
          }
          return () => chain
        },
      }
    )
    return chain
  }

  return {
    supabase: {
      from: (table) => makeChain(table),
      rpc: (fn, args) => {
        rpcCalls.push({ fn, args })
        const out = db.rpc[fn]
        if (out instanceof Error) return Promise.resolve({ data: null, error: out })
        return Promise.resolve({ data: out === undefined ? null : out, error: null })
      },
      auth: {
        getUser: () => Promise.resolve({ data: { user: { id: 'user-sora' } }, error: null }),
        getSession: () => Promise.resolve({ data: { session: { user: { id: 'user-sora' } } }, error: null }),
      },
    },
  }
})

vi.mock('../lib/bankImportDrafts', () => ({ fetchDraft: vi.fn().mockResolvedValue(null) }))
vi.mock('../lib/members', async (orig) => ({
  ...(await orig()),
  fetchAllGroupMembers: mockFetchMembers,
  fetchGroupMembers: mockFetchMembers,
  setMemberAvatar: mockSetMemberAvatar,
  addGuest: mockAddGuest,
  setGuestActive: mockSetGuestActive,
  renameGuest: mockRenameGuest,
  requestClaimLink: mockRequestClaimLink,
  deleteGuestPermanently: mockDeleteGuestPermanently,
}))
vi.mock('../lib/prefetchGroupSettings', async (orig) => ({
  ...(await orig()),
  fetchGroupRosterData: mockFetchGroupRosterData,
  fetchGroupSubscriptionsData: mockFetchGroupSubscriptionsData,
}))
vi.mock('../lib/categories', async (orig) => ({
  ...(await orig()),
  fetchCategories: mockFetchCategories,
}))
vi.mock('../lib/groupRole', () => ({ fetchGroupRole: mockFetchGroupRole }))
vi.mock('../lib/leaveGroup', () => ({ snapshotAndRemoveMember: mockSnapshotAndRemoveMember }))
vi.mock('../lib/groupBudgets', async () => {
  const actual = await vi.importActual('../lib/groupBudgets')
  return {
    ...actual,
    fetchGroupBudgets: mockFetchGroupBudgets,
    saveGroupBudget: mockSaveGroupBudget,
    deleteGroupBudget: mockDeleteGroupBudget,
    setGroupBudgetsEnabled: mockSetGroupBudgetsEnabled,
  }
})

const BASE = '/groups/g-harbor/settings'

function sevenCategories() {
  return ['Market', 'Dining', 'Transit', 'Utilities', 'Lodging', 'Health', 'Fun'].map((name, i) => ({
    id: `cat-${i}`,
    name,
    color: '#534195',
  }))
}

function sharedMembers({ guest = false, count = 2 } = {}) {
  const names = ['Sora', 'Kenji', 'Ren', 'Hana', 'Taro', 'Yumi']
  const list = names.slice(0, count).map((name, idx) => ({
    id: idx === 0 ? 'mem-sora' : `mem-${name.toLowerCase()}`,
    userId: idx === 0 ? 'user-sora' : `user-${name.toLowerCase()}`,
    name,
    isGuest: false,
    active: true,
    avatarIcon: idx === 0 ? 'cat' : null,
    groupAvatarIcon: null,
  }))
  if (guest) {
    list.push({
      id: 'guest-kai',
      userId: null,
      name: 'Kai',
      isGuest: true,
      active: true,
      avatarIcon: null,
      groupAvatarIcon: null,
    })
  }
  return list
}

function setOnline(value) {
  Object.defineProperty(navigator, 'onLine', { value, configurable: true })
  window.dispatchEvent(new Event(value ? 'online' : 'offline'))
}

function isDialogClosed() {
  const dlg = screen.queryByRole('dialog')
  return !dlg || dlg.hasAttribute('inert')
}

function Where() {
  const loc = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <div data-testid="where">{loc.pathname + loc.search}</div>
      <button type="button" onClick={() => navigate(-1)}>
        history-back
      </button>
    </>
  )
}

function renderAt(entries = [BASE]) {
  return render(
    <AuthContext.Provider value={{ user: { id: 'user-sora', email: 'sora@example.test' } }}>
      <CurrencyProvider>
        <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
          <Where />
          <Routes>
            <Route path="/groups/:groupId/settings" element={<GroupSettings />} />
            <Route path="/groups" element={<div>Your groups page</div>} />
            <Route path="/settings" element={<div>Account settings page</div>} />
            <Route path="*" element={<div>Elsewhere</div>} />
          </Routes>
        </MemoryRouter>
      </CurrencyProvider>
    </AuthContext.Provider>
  )
}

const where = () => screen.getByTestId('where').textContent

beforeEach(() => {
  localStorage.clear()
  groupBudgetsCache.clear()
  groupRosterCache.clear()
  groupCategoriesCache.clear()
  groupSubscriptionsCache.clear()
  accountStatsPayloadCache.clear()
  clearGroupCurrencyCache()
  setSettingsLook('list')
  setOnline(true)
  rpcCalls.length = 0
  writes.length = 0
  db.errors = {}
  db.rpc = {}
  db.tables = {
    groups: {
      id: 'g-harbor',
      name: 'Harbor House',
      currency: 'EUR',
      is_personal: false,
      admin_id: 'mem-sora',
      invite_code: 'harbor-123',
      budgets_enabled: false,
      budget_period: 'monthly',
    },
    participants: [
      { id: 'mem-sora', group_id: 'g-harbor', user_id: 'user-sora', display_name: 'Sora', is_guest: false, active: true },
      { id: 'mem-kenji', group_id: 'g-harbor', user_id: 'user-kenji', display_name: 'Kenji', is_guest: false, active: true },
    ],
    group_budget_thresholds: [],
    recurring_bills: [],
    bills: [],
  }
  const members = sharedMembers()
  mockFetchMembers.mockReset().mockResolvedValue(members)
  mockFetchGroupRosterData.mockReset().mockResolvedValue({
    name: 'Harbor House',
    adminId: 'mem-sora',
    inviteCode: 'harbor-123',
    members,
  })
  mockFetchGroupSubscriptionsData.mockReset().mockResolvedValue({
    members,
    categories: sevenCategories(),
    templates: [],
    isPersonal: false,
  })
  mockFetchCategories.mockReset().mockResolvedValue(sevenCategories())
  mockFetchGroupRole.mockReset().mockResolvedValue({
    name: 'Harbor House',
    isPersonal: false,
    adminId: 'mem-sora',
    myParticipantId: 'mem-sora',
    isAdmin: true,
  })
  mockSnapshotAndRemoveMember.mockReset().mockResolvedValue(undefined)
  mockSetMemberAvatar.mockReset().mockResolvedValue(undefined)
  mockAddGuest.mockReset().mockResolvedValue({ id: 'guest-new', name: 'Nori' })
  mockSetGuestActive.mockReset().mockResolvedValue(undefined)
  mockRenameGuest.mockReset().mockResolvedValue(undefined)
  mockRequestClaimLink.mockReset().mockReturnValue(new Promise(() => {}))
  mockDeleteGuestPermanently.mockReset().mockResolvedValue(undefined)
  mockFetchGroupBudgets.mockReset().mockResolvedValue([])
  mockSaveGroupBudget.mockReset().mockResolvedValue(undefined)
  mockDeleteGroupBudget.mockReset().mockResolvedValue(undefined)
  mockSetGroupBudgetsEnabled.mockReset().mockImplementation((_gid, enabled) => Promise.resolve(enabled))
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  vi.useRealTimers()
  setOnline(true)
})

describe('GroupSettings layouts & routing (briefs 2–6)', () => {
  it('renders Overview by default with group name on top and navigates into and back from sections', async () => {
    const user = userEvent.setup()
    renderAt([BASE])

    expect(await screen.findByText('Harbor House')).toBeInTheDocument()
    const categoriesLine = screen.getByRole('button', { name: /Categories/i })
    await user.click(categoriesLine)

    expect(where()).toBe(`${BASE}?section=categories`)
    expect(screen.getByRole('heading', { level: 1, name: /Categories/i })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(where()).toBe(BASE)
  })

  it('pushes history steps in Overview so history back returns to Overview', async () => {
    const user = userEvent.setup()
    renderAt([BASE])

    await user.click(await screen.findByRole('button', { name: /Categories/i }))
    expect(where()).toBe(`${BASE}?section=categories`)

    await user.click(screen.getByRole('button', { name: 'history-back' }))
    expect(where()).toBe(BASE)
  })

  it('renders all 7 section ids and maps legacy members/guests aliases to People', async () => {
    const ids = ['general', 'people', 'categories', 'subscriptions', 'budgets', 'data', 'danger']
    for (const id of ids) {
      const { unmount } = renderAt([`${BASE}?section=${id}`])
      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
      })
      unmount()
    }

    for (const alias of ['members', 'guests']) {
      const { unmount } = renderAt([`${BASE}?section=${alias}`])
      expect(await screen.findByRole('heading', { level: 1, name: /People/i })).toBeInTheDocument()
      unmount()
    }
  })

  it('treats unknown ?section= values as the page itself in Overview', async () => {
    renderAt([`${BASE}?section=unknown-thing`])
    expect(await screen.findByRole('button', { name: /Name and currency/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Leave or delete/i })).toBeInTheDocument()
  })

  it('renders Strip layout with nav, aria-current="page", default general section, and replaces history on section switch', async () => {
    const user = userEvent.setup()
    setSettingsLook('strip')
    renderAt(['/groups', BASE])

    const nav = await screen.findByRole('navigation')
    const generalBtn = within(nav).getByRole('button', { name: /Name and currency/i })
    expect(generalBtn).toHaveAttribute('aria-current', 'page')

    const categoriesBtn = within(nav).getByRole('button', { name: /Categories/i })
    await user.click(categoriesBtn)
    expect(categoriesBtn).toHaveAttribute('aria-current', 'page')
    expect(where()).toBe(`${BASE}?section=categories`)

    await user.click(screen.getByRole('button', { name: 'history-back' }))
    expect(where()).toBe('/groups')
  })

  it('supports sideways swipe in Strip while ignoring edge swipes and swipes starting on an input', async () => {
    setSettingsLook('strip')
    renderAt([BASE])

    const nav = await screen.findByRole('navigation')
    const generalBtn = within(nav).getByRole('button', { name: /Name and currency/i })
    expect(generalBtn).toHaveAttribute('aria-current', 'page')

    // Edge swipe should not change section
    fireEvent.touchStart(document.body, { touches: [{ clientX: 8, clientY: 300 }] })
    fireEvent.touchEnd(document.body, { changedTouches: [{ clientX: -140, clientY: 300 }] })
    expect(within(nav).getByRole('button', { name: /Name and currency/i })).toHaveAttribute('aria-current', 'page')

    // Swipe starting on an input should not change section
    const field = screen.queryByRole('textbox')
    if (field) {
      fireEvent.touchStart(field, { touches: [{ clientX: 250, clientY: 300 }] })
      fireEvent.touchEnd(field, { changedTouches: [{ clientX: 50, clientY: 300 }] })
      expect(within(nav).getByRole('button', { name: /Name and currency/i })).toHaveAttribute('aria-current', 'page')
    }

    // Valid sideways swipe away from edges moves to next section
    const contentTarget = screen.getByRole('heading', { level: 2 })
    fireEvent.touchStart(contentTarget, { touches: [{ clientX: 280, clientY: 320 }] })
    fireEvent.touchEnd(contentTarget, { changedTouches: [{ clientX: 80, clientY: 320 }] })
    await waitFor(() => {
      expect(within(nav).getByRole('button', { name: /Name and currency/i })).not.toHaveAttribute(
        'aria-current',
        'page'
      )
    })
  })

  it('renders Tiles layout with a dialog drawer that closes on history back and Escape', async () => {
    const user = userEvent.setup()
    setSettingsLook('tiles')
    renderAt([BASE])

    await user.click(await screen.findByRole('button', { name: /Categories/i }))
    expect(await screen.findByRole('dialog', { name: /Categories/i })).toBeInTheDocument()
    expect(where()).toBe(`${BASE}?section=categories`)

    await user.click(screen.getByRole('button', { name: 'history-back' }))
    await waitFor(() => expect(isDialogClosed()).toBe(true))
    expect(where()).toBe(BASE)

    await user.click(screen.getByRole('button', { name: /Categories/i }))
    expect(await screen.findByRole('dialog', { name: /Categories/i })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(isDialogClosed()).toBe(true))
    await waitFor(() => expect(where()).toBe(BASE))
  })

  it('closes the Tiles drawer on × button and on outside tap', async () => {
    const user = userEvent.setup()
    setSettingsLook('tiles')
    renderAt([BASE])

    await user.click(await screen.findByRole('button', { name: /Categories/i }))
    const backdropDialog = await screen.findByRole('dialog', { name: /Categories/i })
    fireEvent.click(backdropDialog.parentElement)
    await waitFor(() => expect(isDialogClosed()).toBe(true))
    await waitFor(() => expect(where()).toBe(BASE))

    await user.click(screen.getByRole('button', { name: /Categories/i }))
    const dialog = await screen.findByRole('dialog', { name: /Categories/i })
    const closeBtn = within(dialog).getByRole('button', { name: /close|×/i })
    await user.click(closeBtn)
    await waitFor(() => expect(isDialogClosed()).toBe(true))
    await waitFor(() => expect(where()).toBe(BASE))
  })
})

describe('GroupSettings glance lines & fallback copy (brief 7)', () => {
  it('shows "not known" descriptions when summary data is not loaded yet', async () => {
    mockFetchMembers.mockReturnValue(new Promise(() => {}))
    mockFetchCategories.mockReturnValue(new Promise(() => {}))
    mockFetchGroupSubscriptionsData.mockReturnValue(new Promise(() => {}))

    renderAt([BASE])

    expect(await screen.findByText('Members, guests and the invite link')).toBeInTheDocument()
    expect(screen.getByText('Names and colors')).toBeInTheDocument()
    expect(screen.getByText('Limits for the whole group')).toBeInTheDocument()
    expect(screen.getByText('What repeats by itself')).toBeInTheDocument()
    expect(screen.getByText('From Splitwise, and older bills')).toBeInTheDocument()
  })

  it('shows exact glance summaries for People, Categories, Group budgets (Off), and Subscriptions', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 0, 1, 10))
    const members = sharedMembers({ count: 6, guest: true })
    mockFetchMembers.mockResolvedValue(members)
    mockFetchGroupRosterData.mockResolvedValue({
      name: 'Harbor House',
      adminId: 'mem-sora',
      inviteCode: 'harbor-123',
      members,
    })
    mockFetchCategories.mockResolvedValue(sevenCategories())
    db.tables.recurring_bills = [
      { id: 'r1', title: 'Rent', next_due_date: '2026-01-01', active: true },
    ]
    mockFetchGroupSubscriptionsData.mockResolvedValue({
      members,
      categories: sevenCategories(),
      templates: [{ id: 'r1', title: 'Rent', next_due_date: '2026-01-01', active: true, amount: 900, paid_by: 'mem-sora', frequency: 'monthly', split_member_ids: ['mem-sora'] }],
      isPersonal: false,
    })

    renderAt([BASE])

    expect(await screen.findByText('6 members, 1 guest')).toBeInTheDocument()
    expect(screen.getByText('7 categories')).toBeInTheDocument()
    expect(screen.getByText('Off')).toBeInTheDocument()
    const dueLabel = new Date(2026, 0, 1).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    expect(screen.getByText(new RegExp(`Next: Rent, ${dueLabel}`))).toBeInTheDocument()
  })

  it('shows "1 member", "None yet", "All paused", and budget counts accurately', async () => {
    const oneMember = sharedMembers({ count: 1, guest: false })
    mockFetchMembers.mockResolvedValue(oneMember)
    mockFetchGroupRosterData.mockResolvedValue({
      name: 'Harbor House',
      adminId: 'mem-sora',
      inviteCode: 'harbor-123',
      members: oneMember,
    })
    mockFetchGroupSubscriptionsData.mockResolvedValue({
      members: oneMember,
      categories: sevenCategories(),
      templates: [],
      isPersonal: false,
    })
    db.tables.groups.budgets_enabled = true
    db.tables.groups.group_budgets_enabled = true
    db.tables.groups.budget_period = 'monthly'
    mockFetchGroupRole.mockResolvedValue({
      name: 'Harbor House',
      isPersonal: false,
      adminId: 'mem-sora',
      myParticipantId: 'mem-sora',
      isAdmin: true,
      groupBudgetsEnabled: true,
      budgetsEnabled: true,
    })
    mockFetchGroupBudgets.mockResolvedValue([
      { id: 'b1', group_id: 'g-harbor', category_id: 'cat-0', amount: '200.00' },
      { id: 'b2', group_id: 'g-harbor', category_id: 'cat-1', amount: '150.00' },
    ])

    const { unmount } = renderAt([BASE])
    expect(await screen.findByText('1 member')).toBeInTheDocument()
    expect(screen.getByText('None yet')).toBeInTheDocument()
    expect(screen.getByText('2 set, monthly')).toBeInTheDocument()
    unmount()

    groupBudgetsCache.clear()
    db.tables.groups.budget_period = 'weekly'
    mockFetchGroupSubscriptionsData.mockResolvedValue({
      members: oneMember,
      categories: sevenCategories(),
      templates: [{ id: 'r1', title: 'Rent', next_due_date: '2026-01-01', active: false, amount: 900, paid_by: 'mem-sora', frequency: 'monthly', split_member_ids: ['mem-sora'] }],
      isPersonal: false,
    })
    renderAt([BASE])
    expect(await screen.findByText('All paused')).toBeInTheDocument()
    expect(screen.getByText('2 set, weekly')).toBeInTheDocument()
  })

  it('shows a load failure inside the section and never as a wrong summary on Overview', async () => {
    const user = userEvent.setup()
    mockFetchCategories.mockRejectedValue(new Error('Categories unavailable'))
    renderAt([BASE])

    expect(await screen.findByText('Names and colors')).toBeInTheDocument()
    expect(screen.queryByText('0 categories')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Categories/i }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })
})

describe('GroupSettings group gone, Personal space, roles, and offline (briefs 9, 10, 17, 21)', () => {
  it('redirects back to /groups with "This group is no longer available." when the group is gone', async () => {
    db.tables.groups = null
    mockFetchGroupRole.mockResolvedValue(null)
    renderAt([BASE])

    expect(await screen.findByText('Your groups page')).toBeInTheDocument()
    expect(screen.getByText('This group is no longer available.')).toBeInTheDocument()
  })

  it('hides People, Group budgets, and Mute this group in a Personal space', async () => {
    db.tables.groups = {
      id: 'g-personal',
      name: 'Personal',
      currency: 'EUR',
      is_personal: true,
      admin_id: 'mem-sora',
    }
    mockFetchGroupRole.mockResolvedValue({
      name: 'Personal',
      isPersonal: true,
      adminId: 'mem-sora',
      myParticipantId: 'mem-sora',
      isAdmin: true,
    })
    renderAt(['/groups/g-personal/settings'])

    expect(await screen.findByRole('button', { name: /Name and currency/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /People/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Group budgets/i })).not.toBeInTheDocument()

    await userEvent.setup().click(screen.getByRole('button', { name: /Name and currency/i }))
    expect(screen.queryByText(/Mute this group/i)).not.toBeInTheDocument()
  })

  it('lets anyone rename, lets only admin change currency, and shows "Mute this group" in shared groups', async () => {
    db.tables.groups = {
      id: 'g-harbor',
      name: 'Harbor House',
      currency: 'EUR',
      is_personal: false,
      admin_id: 'mem-kenji',
    }
    mockFetchGroupRole.mockResolvedValue({
      name: 'Harbor House',
      isPersonal: false,
      adminId: 'mem-kenji',
      myParticipantId: 'mem-sora',
      isAdmin: false,
    })
    renderAt([`${BASE}?section=general`])

    const nameInput = await screen.findByDisplayValue('Harbor House')
    expect(nameInput).toBeEnabled()
    expect(screen.getByText(/Mute this group/i)).toBeInTheDocument()

    const currencyControl = screen.queryByRole('combobox', { name: /currency/i }) || screen.queryByLabelText(/currency/i)
    if (currencyControl) {
      expect(currencyControl).toBeDisabled()
    } else {
      expect(screen.getByText(/EUR/)).toBeInTheDocument()
    }
  })

  it('hides Group budgets from non-admin when off, says they are off on direct link, and shows limit-only text when on', async () => {
    db.tables.groups = {
      id: 'g-harbor',
      name: 'Harbor House',
      currency: 'EUR',
      is_personal: false,
      admin_id: 'mem-kenji',
      budgets_enabled: false,
    }
    mockFetchGroupRole.mockResolvedValue({
      name: 'Harbor House',
      isPersonal: false,
      adminId: 'mem-kenji',
      myParticipantId: 'mem-sora',
      isAdmin: false,
    })

    const { unmount } = renderAt([BASE])
    await screen.findByRole('button', { name: /Name and currency/i })
    expect(screen.queryByRole('button', { name: /Group budgets/i })).not.toBeInTheDocument()
    unmount()

    const { unmount: unmountDirect } = renderAt([`${BASE}?section=budgets`])
    expect(await screen.findByText(/off/i)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /Enable shared group budgets/i })).not.toBeInTheDocument()
    unmountDirect()

    groupBudgetsCache.clear()
    db.tables.groups.budgets_enabled = true
    db.tables.groups.group_budgets_enabled = true
    mockFetchGroupRole.mockResolvedValue({
      name: 'Harbor House',
      isPersonal: false,
      adminId: 'mem-kenji',
      myParticipantId: 'mem-sora',
      isAdmin: false,
      groupBudgetsEnabled: true,
      budgetsEnabled: true,
    })
    mockFetchGroupBudgets.mockResolvedValue([
      { id: 'b1', group_id: 'g-harbor', category_id: 'cat-0', amount: '250.00' },
    ])
    renderAt([`${BASE}?section=budgets`])

    expect(await screen.findByText('Market')).toBeInTheDocument()
    expect(screen.queryByText('Dining')).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /Enable shared group budgets/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('gives admin a switch and a field per category in Group budgets', async () => {
    db.tables.groups.budgets_enabled = true
    db.tables.groups.group_budgets_enabled = true
    mockFetchGroupRole.mockResolvedValue({
      name: 'Harbor House',
      isPersonal: false,
      adminId: 'mem-sora',
      myParticipantId: 'mem-sora',
      isAdmin: true,
      groupBudgetsEnabled: true,
      budgetsEnabled: true,
    })
    renderAt([`${BASE}?section=budgets`])

    expect(
      await screen.findByRole('checkbox', { name: /Enable shared group budgets/i })
    ).toBeInTheDocument()
    expect(await screen.findByLabelText(/Market/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Dining/i)).toBeInTheDocument()
  })

  it('allows reading sections offline while disabling controls that need a connection', async () => {
    const { unmount } = renderAt([`${BASE}?section=categories`])
    expect(await screen.findByRole('button', { name: 'Market' })).toBeInTheDocument()
    unmount()

    setOnline(false)
    renderAt([`${BASE}?section=categories`])

    expect(await screen.findByRole('button', { name: 'Market' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add a category' })).toBeDisabled()
  })
})

describe('GroupSettings People section (brief 18)', () => {
  it('shows invite link, unfolding QR code, faces with you/admin labels, and admin actions on others', async () => {
    const user = userEvent.setup()
    const members = sharedMembers({ count: 2, guest: true })
    mockFetchGroupRosterData.mockResolvedValue({
      name: 'Harbor House',
      adminId: 'mem-sora',
      inviteCode: 'harbor-123',
      members,
    })

    renderAt([`${BASE}?section=people`])

    expect(await screen.findByRole('button', { name: /Share an invite link/i })).toBeInTheDocument()
    const qrBtn = screen.getByRole('button', { name: 'QR code' })
    await user.click(qrBtn)
    expect(qrBtn).toHaveAttribute('aria-expanded', 'true')

    expect(screen.getByText(/you/i)).toBeInTheDocument()
    expect(screen.getByText(/admin/i)).toBeInTheDocument()

    // Admin tapping self opens avatars
    const soraBtn = screen.getByRole('button', { name: /Sora/i })
    await user.click(soraBtn)
    expect(soraBtn).toHaveAttribute('aria-expanded', 'true')

    // Admin tapping another member gives Change avatar, Make admin, Remove
    const kenjiBtn = screen.getByRole('button', { name: /Kenji/i })
    await user.click(kenjiBtn)
    expect(kenjiBtn).toHaveAttribute('aria-expanded', 'true')
    const memberPanel = document.querySelector('.set-person-more')
    expect(within(memberPanel).getByRole('button', { name: 'Change avatar' })).toBeInTheDocument()
    expect(within(memberPanel).getByRole('button', { name: 'Make admin' })).toBeInTheDocument()
    expect(within(memberPanel).getByRole('button', { name: 'Remove' })).toBeInTheDocument()

    await user.click(within(memberPanel).getByRole('button', { name: 'Make admin' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: /Cancel/i }))
  })

  it('does not render other members as buttons for non-admins, and allows any member to unfold/archive/restore guests while only admin can Delete', async () => {
    const user = userEvent.setup()
    const members = sharedMembers({ count: 2, guest: true })
    mockFetchGroupRosterData.mockResolvedValue({
      name: 'Harbor House',
      adminId: 'mem-kenji',
      inviteCode: 'harbor-123',
      members,
    })
    mockFetchGroupRole.mockResolvedValue({
      name: 'Harbor House',
      isPersonal: false,
      adminId: 'mem-kenji',
      myParticipantId: 'mem-sora',
      isAdmin: false,
    })

    const { unmount } = renderAt([`${BASE}?section=people`])
    await screen.findByText('Kenji')
    expect(screen.queryByRole('button', { name: /Kenji/i })).not.toBeInTheDocument()

    // Guest unfolds for non-admin
    const kaiBtn = screen.getByRole('button', { name: 'Kai' })
    await user.click(kaiBtn)
    expect(kaiBtn).toHaveAttribute('aria-expanded', 'true')
    const kaiPanel = document.getElementById(kaiBtn.getAttribute('aria-controls'))
    expect(within(kaiPanel).getByRole('button', { name: /Send their claim link/i })).toBeDisabled()
    await user.click(within(kaiPanel).getByRole('button', { name: /^Remove$/i }))
    expect(mockSetGuestActive).toHaveBeenCalledWith('guest-kai', false)
    unmount()

    // Archived guest: non-admin sees Restore, not Delete; admin sees Delete requiring typed name
    const archivedMembers = members.map((m) => (m.id === 'guest-kai' ? { ...m, active: false } : m))
    mockFetchGroupRosterData.mockResolvedValue({
      name: 'Harbor House',
      adminId: 'mem-kenji',
      inviteCode: 'harbor-123',
      members: archivedMembers,
    })
    const { unmount: unmountNonAdminArchived } = renderAt([`${BASE}?section=people`])
    expect(await screen.findByText(/Archived guests/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Restore/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Delete Kai/i })).not.toBeInTheDocument()
    unmountNonAdminArchived()

    mockFetchGroupRosterData.mockResolvedValue({
      name: 'Harbor House',
      adminId: 'mem-sora',
      inviteCode: 'harbor-123',
      members: archivedMembers,
    })
    renderAt([`${BASE}?section=people`])
    await screen.findByText(/Archived guests/i)
    await user.click(screen.getByRole('button', { name: /Delete Kai/i }))
    const dialog = await screen.findByRole('dialog')
    const confirmBtn = within(dialog).getByRole('button', { name: /Delete/i })
    expect(confirmBtn).toBeDisabled()
    await user.type(within(dialog).getByRole('textbox'), 'Kai')
    expect(confirmBtn).toBeEnabled()
  })

  it('opens directly on the person referenced by ?section=people&avatar=<member id>', async () => {
    const members = sharedMembers({ count: 2, guest: false })
    mockFetchGroupRosterData.mockResolvedValue({
      name: 'Harbor House',
      adminId: 'mem-sora',
      inviteCode: 'harbor-123',
      members,
    })

    renderAt([`${BASE}?section=people&avatar=mem-kenji`])

    const kenjiBtn = await screen.findByRole('button', { name: /Kenji/i })
    expect(kenjiBtn).toHaveAttribute('aria-expanded', 'true')
  })
})
