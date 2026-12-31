import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import GroupSettings from './GroupSettings'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupBudgetsCache } from '../lib/groupBudgetsCache'
import { groupCategoriesCache } from '../lib/groupCategoriesCache'
import { groupRosterCache } from '../lib/groupRosterCache'
import { groupSubscriptionsCache } from '../lib/groupSubscriptionsCache'
import { setSettingsLook, SETTINGS_LOOKS } from '../lib/settingsLook'

const { db, mockFetchMembers, mockFetchCategories } = vi.hoisted(() => ({
  db: { tables: {}, rpc: {}, error: null },
  mockFetchMembers: vi.fn(),
  mockFetchCategories: vi.fn(),
}))

vi.mock('../supabaseClient', () => {
  const makeChain = (table) => {
    const raw = () => db.tables[table]
    const rows = () => {
      const v = raw()
      return v === undefined ? [] : Array.isArray(v) ? v : [v]
    }
    const chain = new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === 'then')
            return (res, rej) => {
              const v = raw()
              const data = v === undefined ? [] : v
              return Promise.resolve({ data, error: null }).then(res, rej)
            }
          if (prop === 'single' || prop === 'maybeSingle')
            return () => Promise.resolve({ data: db.error ? null : (rows()[0] ?? null), error: db.error })
          return () => chain
        },
      }
    )
    return chain
  }
  return {
    supabase: {
      from: (table) => makeChain(table),
      rpc: (fn) => {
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
vi.mock('../components/GroupPeopleSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupCategoriesSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupSubscriptionsSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupDangerZoneSection', () => ({ default: () => <div /> }))

const AUTH = { user: { id: 'user-me' }, session: { user: { id: 'user-me' } }, loading: false }

function renderAt(path) {
  return render(
    <AuthContext.Provider value={AUTH}>
      <CurrencyProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/groups/:groupId/settings" element={<GroupSettings />} />
            <Route path="/groups/:groupId/payments-among-bills" element={<div>Payments page</div>} />
          </Routes>
        </MemoryRouter>
      </CurrencyProvider>
    </AuthContext.Provider>
  )
}

beforeEach(() => {
  db.rpc = {}
  db.error = null
  db.tables = { groups: { id: 'g1', name: 'Casa', is_personal: false, admin_id: 'm-me' } }
  for (const cache of [groupBudgetsCache, groupCategoriesCache, groupRosterCache, groupSubscriptionsCache]) cache.clear()
  localStorage.clear()
  mockFetchMembers.mockReset().mockResolvedValue([{ id: 'm-me', userId: 'user-me', name: 'Alice', active: true }])
  mockFetchCategories.mockReset().mockResolvedValue([])
})

describe.each(SETTINGS_LOOKS)('GroupSettings → Payments among your bills (%s look)', (look) => {
  beforeEach(() => setSettingsLook(look))

  it('links to /groups/:groupId/payments-among-bills under Import and tidy up for a shared group', async () => {
    renderAt('/groups/g1/settings?section=data')
    const link = await screen.findByRole('link', { name: /Payments among your bills/i })
    expect(link).toHaveAttribute('href', '/groups/g1/payments-among-bills')
  })

  it('does not offer Payments among your bills in the Personal group', async () => {
    db.tables.groups = { id: 'g1', name: 'Personal', is_personal: true, admin_id: 'm-me' }
    renderAt('/groups/g1/settings?section=data')
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument())
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('link', { name: /Payments among your bills/i })).not.toBeInTheDocument()
  })
})
