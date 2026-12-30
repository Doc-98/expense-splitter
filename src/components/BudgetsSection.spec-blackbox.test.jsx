import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BudgetsSection from './BudgetsSection'
import { budgetsCache } from '../lib/budgetsCache'
import { CurrencyProvider } from '../context/CurrencyProvider'

vi.mock('../supabaseClient', () => ({ supabase: {} }))

const { mockFetchBudgetsData, mockSaveThreshold, mockDeleteThreshold } = vi.hoisted(() => ({
  mockFetchBudgetsData: vi.fn(),
  mockSaveThreshold: vi.fn(),
  mockDeleteThreshold: vi.fn(),
}))

vi.mock('../lib/prefetchSettings', () => ({ fetchBudgetsData: mockFetchBudgetsData }))
vi.mock('../lib/thresholds', () => ({ saveThreshold: mockSaveThreshold, deleteThreshold: mockDeleteThreshold }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('../lib/categories', () => ({
  DEFAULT_CATEGORIES: [
    { name: 'Groceries', color: '#534195' },
    { name: 'Eating out', color: '#c77510' },
    { name: 'Household', color: '#359e59' },
    { name: 'Bills & utilities', color: '#b572a0' },
    { name: 'Transport', color: '#2384d8' },
    { name: 'Health', color: '#a52030' },
    { name: 'Other', color: '#6a6966' },
  ],
}))

function dataFixture(overrides = {}) {
  return {
    customCategories: [],
    thresholdByKey: new Map([['groceries', { category_name: 'Groceries', amount: 250 }]]),
    ...overrides,
  }
}

beforeEach(() => {
  mockFetchBudgetsData.mockReset().mockResolvedValue(dataFixture())
  mockSaveThreshold.mockReset().mockResolvedValue(undefined)
  mockDeleteThreshold.mockReset().mockResolvedValue(undefined)
  localStorage.clear()
  budgetsCache.clear()
})

afterEach(() => {
  localStorage.clear()
  budgetsCache.clear()
  vi.useRealTimers()
})

function renderSection() {
  return render(
    <CurrencyProvider>
      <BudgetsSection />
    </CurrencyProvider>,
  )
}

describe('BudgetsSection', () => {
  it('offers Week and Month toggle and labels the category field Groceries budget', async () => {
    const user = userEvent.setup()
    renderSection()

    const field = await screen.findByLabelText(/Groceries budget/i)
    expect(field).toBeInTheDocument()

    const weekBtn = screen.getByRole('button', { name: 'Week' })
    const monthBtn = screen.getByRole('button', { name: 'Month' })
    expect(weekBtn).toBeInTheDocument()
    expect(monthBtn).toBeInTheDocument()

    await user.click(weekBtn)
    expect(weekBtn).toHaveAttribute('aria-pressed', 'true')
    await user.click(monthBtn)
    expect(monthBtn).toHaveAttribute('aria-pressed', 'true')
  })

  it('saves the budget on blur and on Enter', async () => {
    const user = userEvent.setup()
    renderSection()

    const field = await screen.findByLabelText(/Groceries budget/i)
    await user.clear(field)
    await user.type(field, '320')
    fireEvent.blur(field)

    await waitFor(() => {
      expect(mockSaveThreshold).toHaveBeenCalledWith('user-me', 'Groceries', 320)
    })

    mockSaveThreshold.mockClear()
    await user.clear(field)
    await user.type(field, '180{Enter}')

    await waitFor(() => {
      expect(mockSaveThreshold).toHaveBeenCalledWith('user-me', 'Groceries', 180)
    })
  })

  it('removes the budget when cleared and submitted', async () => {
    const user = userEvent.setup()
    renderSection()

    const field = await screen.findByLabelText(/Groceries budget/i)
    await user.clear(field)
    fireEvent.blur(field)

    await waitFor(() => {
      expect(mockDeleteThreshold).toHaveBeenCalledWith('user-me', 'Groceries')
    })
    expect(mockSaveThreshold).not.toHaveBeenCalled()
  })

  it.each(['abc', '0', '-25'])('shows an error and saves nothing for invalid value %s', async (badValue) => {
    const user = userEvent.setup()
    renderSection()

    const field = await screen.findByLabelText(/Groceries budget/i)
    await user.clear(field)
    await user.type(field, badValue)
    fireEvent.blur(field)

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(mockSaveThreshold).not.toHaveBeenCalled()
    expect(mockDeleteThreshold).not.toHaveBeenCalled()
  })

  it('saves an amount still being typed when the section unmounts without blur', async () => {
    const user = userEvent.setup()
    const { unmount } = renderSection()

    const field = await screen.findByLabelText(/Groceries budget/i)
    await user.clear(field)
    await user.type(field, '410')
    // Intentionally keep focus in field and unmount directly.
    unmount()

    await waitFor(() => {
      expect(mockSaveThreshold).toHaveBeenCalledWith('user-me', 'Groceries', 410)
    })
  })
})
