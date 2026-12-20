import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import GroupSettings from './GroupSettings'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'

const { db, rpcCalls, writes, mockFetchMembers, mockFetchCategories } = vi.hoisted(() => ({
  db: { tables: {}, rpc: {} },
  rpcCalls: [],
  writes: [],
  mockFetchMembers: vi.fn(),
  mockFetchCategories: vi.fn(),
}))

// Generic chainable fake: answers by table name; unknown tables return empty
// data. `.single()` / `.maybeSingle()` give one row, awaiting the chain gives
// the array.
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
          if (['insert', 'upsert', 'update', 'delete'].includes(prop))
            return (...a) => {
              writes.push({ table, method: prop, args: a })
              return chain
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
        return Promise.resolve({ data: out === undefined ? null : out, error: null })
      },
      auth: {
        getUser: () => Promise.resolve({ data: { user: { id: 'user-me' } }, error: null }),
        getSession: () => Promise.resolve({ data: { session: { user: { id: 'user-me' } } }, error: null }),
      },
    },
  }
})
vi.mock('../lib/members', async (orig) => ({
  ...(await orig()),
  fetchAllGroupMembers: mockFetchMembers,
  fetchGroupMembers: mockFetchMembers,
}))
vi.mock('../lib/categories', async (orig) => ({ ...(await orig()), fetchCategories: mockFetchCategories }))
vi.mock('../components/GroupGeneralSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupMembersSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupGuestsSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupCategoriesSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupSubscriptionsSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupDataSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupDangerZoneSection', () => ({ default: () => <div /> }))

const MEMBERS = [
  { id: 'member-me', userId: 'user-me', name: 'Alice', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-bob', userId: 'user-bob', name: 'Bob', avatarIcon: null, isGuest: false, active: true },
]
const CATEGORIES = [
  { id: 'cat-food', name: 'Food', color: '#aa0000', group_id: 'g1' },
  { id: 'cat-fun', name: 'Fun', color: '#00aa00', group_id: 'g1' },
]

function setup({ admin, enabled, personal = false, budgets = [] }) {
  rpcCalls.length = 0
  writes.length = 0
  db.rpc = { set_group_budgets_enabled: !enabled, is_group_admin: admin }
  db.tables = {
    groups: {
      id: 'g1',
      name: 'Casa',
      is_personal: personal,
      admin_id: admin ? 'member-me' : 'member-bob',
      group_budgets_enabled: enabled,
    },
    group_members: [
      { id: 'member-me', user_id: 'user-me', group_id: 'g1', active: true, display_name: 'Alice' },
      { id: 'member-bob', user_id: 'user-bob', group_id: 'g1', active: true, display_name: 'Bob' },
    ],
    group_budgets: budgets,
    categories: CATEGORIES,
  }
  mockFetchMembers.mockReset().mockResolvedValue(MEMBERS)
  mockFetchCategories.mockReset().mockResolvedValue(CATEGORIES)
}

function renderAt(search = '?section=budgets') {
  const auth = { user: { id: 'user-me' }, session: { user: { id: 'user-me' } }, loading: false }
  return render(
    <AuthContext.Provider value={auth}>
      <CurrencyProvider>
        <MemoryRouter initialEntries={[`/groups/g1/settings${search}`]}>
          <Routes>
            <Route path="/groups/:groupId/settings" element={<GroupSettings />} />
          </Routes>
        </MemoryRouter>
      </CurrencyProvider>
    </AuthContext.Provider>
  )
}

const BUDGET_ROWS = [{ id: 'b1', group_id: 'g1', category_id: 'cat-food', amount: 100 }]
// The app's switches are styled checkboxes (role=checkbox, aria-label), not role=switch.
const switchEl = () => screen.queryByRole('checkbox', { name: /shared group budgets/i })

beforeEach(() => localStorage.clear())

describe('GroupSettings -> Budgets (black box)', () => {
  it('admin sees the "Shared group budgets" switch, off by default', async () => {
    setup({ admin: true, enabled: false })
    renderAt()
    const sw = await screen.findByRole('checkbox', { name: /shared group budgets/i })
    expect(sw).not.toBeChecked()
  })

  it('admin toggling the switch calls set_group_budgets_enabled with enabled:true', async () => {
    setup({ admin: true, enabled: false })
    const user = userEvent.setup({ delay: null })
    renderAt()
    await user.click(await screen.findByRole('checkbox', { name: /shared group budgets/i }))
    await waitFor(() =>
      expect(rpcCalls).toContainEqual({
        fn: 'set_group_budgets_enabled',
        args: { target_group_id: 'g1', enabled: true },
      })
    )
  })

  it('admin with budgets on sees an editable input per category', async () => {
    setup({ admin: true, enabled: true, budgets: BUDGET_ROWS })
    renderAt()
    await screen.findByRole('checkbox', { name: /shared group budgets/i })
    await waitFor(() => expect(screen.getAllByRole('textbox').length + screen.queryAllByRole('spinbutton').length).toBeGreaterThanOrEqual(2))
  })

  it('a non-admin never sees the switch when budgets are on', async () => {
    setup({ admin: false, enabled: true, budgets: BUDGET_ROWS })
    renderAt()
    await screen.findByText('Only the group admin can edit group budgets.')
    expect(switchEl()).not.toBeInTheDocument()
  })

  it('a non-admin never sees the switch when budgets are off', async () => {
    setup({ admin: false, enabled: false })
    renderAt()
    await screen.findByText(/turned off/i)
    expect(switchEl()).not.toBeInTheDocument()
  })

  it('a non-admin with budgets on sees the read-only note and no editable inputs', async () => {
    setup({ admin: false, enabled: true, budgets: BUDGET_ROWS })
    renderAt()
    expect(await screen.findByText('Only the group admin can edit group budgets.')).toBeInTheDocument()
    expect(screen.queryAllByRole('textbox')).toHaveLength(0)
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0)
  })

  it('a non-admin with budgets off has no Budgets tab in the nav', async () => {
    setup({ admin: false, enabled: false })
    renderAt('')
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('General'))
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('button', { name: /^budgets$/i })).not.toBeInTheDocument()
  })

  it('a non-admin with budgets off who opens ?section=budgets sees a read-only "turned off" note', async () => {
    setup({ admin: false, enabled: false })
    renderAt()
    expect(await screen.findByText(/turned off/i)).toBeInTheDocument()
    expect(screen.queryAllByRole('textbox')).toHaveLength(0)
  })

  it('a non-admin with budgets on does get the Budgets tab', async () => {
    setup({ admin: false, enabled: true, budgets: BUDGET_ROWS })
    renderAt('')
    expect(await screen.findByRole('button', { name: /^budgets$/i })).toBeInTheDocument()
  })

  it('a personal group has no Budgets section or tab', async () => {
    setup({ admin: true, enabled: false, personal: true })
    renderAt()
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('General'))
    expect(screen.queryByRole('button', { name: /^budgets$/i })).not.toBeInTheDocument()
    expect(switchEl()).not.toBeInTheDocument()
  })

  it('admin entering 0 shows an inline error and does not save', async () => {
    setup({ admin: true, enabled: true, budgets: [] })
    const user = userEvent.setup({ delay: null })
    renderAt()
    await screen.findByRole('checkbox', { name: /shared group budgets/i })
    const inputs = await waitFor(() => {
      const found = [...screen.queryAllByRole('textbox'), ...screen.queryAllByRole('spinbutton')]
      expect(found.length).toBeGreaterThan(0)
      return found
    })
    await user.type(inputs[0], '0')
    await user.tab()
    expect(await screen.findByText(/valid budget amount/i)).toBeInTheDocument()
    expect(writes.filter((w) => w.table === 'group_budgets')).toEqual([])
  })

  it('admin clearing a saved amount deletes the row instead of saving 0', async () => {
    setup({ admin: true, enabled: true, budgets: BUDGET_ROWS })
    const user = userEvent.setup({ delay: null })
    renderAt()
    const input = await waitFor(() => {
      const el = screen.getAllByRole('textbox').concat(screen.queryAllByRole('spinbutton')).find((e) => /100/.test(e.value))
      expect(el).toBeTruthy()
      return el
    })
    await user.clear(input)
    await user.tab()
    await waitFor(() => expect(writes.some((w) => w.table === 'group_budgets' && w.method === 'delete')).toBe(true))
    expect(writes.some((w) => w.method === 'upsert' || w.method === 'insert')).toBe(false)
  })
})
