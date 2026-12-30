import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupBudgetsCache } from '../lib/groupBudgetsCache'
import GroupBudgetsSettingsSection from './GroupBudgetsSettingsSection'
import SharedGroupBudgetsSection from './SharedGroupBudgetsSection'

const {
  mockFetchGroupRole,
  mockFetchCategories,
  mockFetchGroupBudgets,
  mockSaveGroupBudget,
  mockDeleteGroupBudget,
  mockSetGroupBudgetsEnabled,
} = vi.hoisted(() => ({
  mockFetchGroupRole: vi.fn(),
  mockFetchCategories: vi.fn(),
  mockFetchGroupBudgets: vi.fn(),
  mockSaveGroupBudget: vi.fn(),
  mockDeleteGroupBudget: vi.fn(),
  mockSetGroupBudgetsEnabled: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../lib/groupRole', () => ({ fetchGroupRole: mockFetchGroupRole }))
vi.mock('../lib/categories', () => ({ fetchCategories: mockFetchCategories }))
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

const USER = { id: 'u1', email: 'alice@example.com' }
const CATS = [
  { id: 'c1', name: 'Groceries', color: '#4B5E99' },
  { id: 'c2', name: 'Eating out', color: '#C86D2D' },
]

function wrap(element, path = '/groups/g1/settings') {
  return render(
    <CurrencyProvider>
      <AuthContext.Provider value={{ session: { user: USER }, user: USER, displayName: 'Alice', setDisplayName: vi.fn() }}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/groups/:groupId/settings" element={element} />
            <Route path="/groups/:groupId/stats" element={element} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </CurrencyProvider>
  )
}

beforeEach(() => {
  groupBudgetsCache.clear()
  mockFetchGroupRole.mockReset()
  mockFetchCategories.mockReset().mockResolvedValue(CATS)
  mockFetchGroupBudgets.mockReset().mockResolvedValue([])
  mockSaveGroupBudget.mockReset().mockResolvedValue(undefined)
  mockDeleteGroupBudget.mockReset().mockResolvedValue(undefined)
  mockSetGroupBudgetsEnabled.mockReset().mockImplementation((_gid, enabled) => Promise.resolve(enabled))
})

describe('GroupBudgetsSettingsSection', () => {
  it('shows the opt-in switch (off by default) to the admin, lets them enable it, and saves/deletes category budgets', async () => {
    mockFetchGroupRole.mockResolvedValue({
      name: 'Flat 3B',
      isPersonal: false,
      isAdmin: true,
      groupBudgetsEnabled: false,
    })

    wrap(<GroupBudgetsSettingsSection />)

    const toggle = await screen.findByRole('checkbox', { name: 'Enable shared group budgets' })
    expect(toggle).not.toBeChecked()
    expect(screen.queryByLabelText('Groceries group budget')).toBeNull()

    fireEvent.click(toggle)
    await waitFor(() => expect(mockSetGroupBudgetsEnabled).toHaveBeenCalledWith('g1', true))
    expect(toggle).toBeChecked()

    const groceriesInput = await screen.findByLabelText('Groceries group budget')
    fireEvent.change(groceriesInput, { target: { value: '300' } })
    fireEvent.blur(groceriesInput)
    await waitFor(() => expect(mockSaveGroupBudget).toHaveBeenCalledWith('g1', 'c1', 300))

    // Clearing removes the row
    fireEvent.change(groceriesInput, { target: { value: '' } })
    fireEvent.blur(groceriesInput)
    await waitFor(() => expect(mockDeleteGroupBudget).toHaveBeenCalledWith('g1', 'c1'))
  })

  it('saves what is still being typed when the page is left', async () => {
    mockFetchGroupRole.mockResolvedValue({ name: 'Flat 3B', isPersonal: false, isAdmin: true, groupBudgetsEnabled: true })
    const { unmount } = wrap(<GroupBudgetsSettingsSection />)
    fireEvent.change(await screen.findByLabelText('Groceries group budget'), { target: { value: '300' } })
    unmount()
    expect(mockSaveGroupBudget).toHaveBeenCalledExactlyOnceWith('g1', 'c1', 300)
  })

  it('never shows the switch or edit inputs to a non-admin member, showing read-only amounts when enabled', async () => {
    mockFetchGroupRole.mockResolvedValue({
      name: 'Flat 3B',
      isPersonal: false,
      isAdmin: false,
      groupBudgetsEnabled: true,
    })
    mockFetchGroupBudgets.mockResolvedValue([{ id: 'gb1', group_id: 'g1', category_id: 'c1', amount: '250.00' }])

    wrap(<GroupBudgetsSettingsSection />)

    expect(await screen.findByText('Only the group admin can edit group budgets.')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Enable shared group budgets' })).toBeNull()
    expect(screen.queryByLabelText('Groceries group budget')).toBeNull()
    expect(screen.getByText('Groceries')).toBeInTheDocument()
    expect(screen.getByText('€250.00')).toBeInTheDocument()
  })

  it('tells a non-admin that budgets are off when disabled, without showing the switch', async () => {
    mockFetchGroupRole.mockResolvedValue({
      name: 'Flat 3B',
      isPersonal: false,
      isAdmin: false,
      groupBudgetsEnabled: false,
    })

    wrap(<GroupBudgetsSettingsSection />)

    expect(await screen.findByText(/Shared group budgets are turned off/i)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Enable shared group budgets' })).toBeNull()
  })
})

describe('SharedGroupBudgetsSection', () => {
  it('shows progress against total group spending (not individual share) to every member', () => {
    const today = new Date()
    const yyyy = today.getFullYear()
    const mm = String(today.getMonth() + 1).padStart(2, '0')
    const dd = String(today.getDate()).padStart(2, '0')

    const payload = {
      version: 1,
      time_zone: 'UTC',
      days: [
        {
          day: `${yyyy}-${mm}-${dd}`,
          bill_count: 1,
          total: 32000,
          categories: { c1: 32000 },
          members: {
            m1: { paid: 32000, consumed: 16000 },
            m2: { paid: 0, consumed: 16000 },
          },
          top_bills: [],
        },
      ],
    }

    const budgets = [{ id: 'gb1', group_id: 'g1', category_id: 'c1', amount: '300.00' }]

    wrap(
      <SharedGroupBudgetsSection
        groupId="g1"
        payload={payload}
        categories={CATS}
        budgets={budgets}
        budgetPeriod="month"
        isAdmin={false}
        offset={0}
        onOffset={() => {}}
      />,
      '/groups/g1/stats'
    )

    expect(screen.getByText('Group budgets')).toBeInTheDocument()
    // The note under them names the month the way the stepper does.
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled()
    const periodLabel = document.querySelector('.period-step-name').textContent
    expect(screen.getByText(`Total group spending (all members combined) for ${periodLabel}.`)).toBeInTheDocument()
    // Total group spend is €320.00 against €300.00 (over budget), NOT €160.00 personal share
    expect(screen.getByText('€320.00')).toBeInTheDocument()
    expect(screen.getByText('€300.00')).toBeInTheDocument()
    expect(screen.queryByText(/Group settings → Budgets/i)).toBeNull()
  })
})
