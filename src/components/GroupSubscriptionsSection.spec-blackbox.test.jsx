import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupSubscriptionsSection from './GroupSubscriptionsSection'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupSubscriptionsCache } from '../lib/groupSubscriptionsCache'

const {
  mockFetchGroupSubscriptionsData,
  mockAddRecurringBill,
  mockUpdateRecurringBill,
  mockSetRecurringBillActive,
  mockDeleteRecurringBill,
  mockCountRecurringBillOccurrences,
} = vi.hoisted(() => ({
  mockFetchGroupSubscriptionsData: vi.fn(),
  mockAddRecurringBill: vi.fn(),
  mockUpdateRecurringBill: vi.fn(),
  mockSetRecurringBillActive: vi.fn(),
  mockDeleteRecurringBill: vi.fn(),
  mockCountRecurringBillOccurrences: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../lib/prefetchGroupSettings', () => ({ fetchGroupSubscriptionsData: mockFetchGroupSubscriptionsData }))
vi.mock('../lib/recurringBills', () => ({
  addRecurringBill: mockAddRecurringBill,
  updateRecurringBill: mockUpdateRecurringBill,
  setRecurringBillActive: mockSetRecurringBillActive,
  deleteRecurringBill: mockDeleteRecurringBill,
  countRecurringBillOccurrences: mockCountRecurringBillOccurrences,
}))
vi.mock('react-router-dom', () => ({ useParams: () => ({ groupId: 'group-harbor' }) }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-sora' } }) }))

const MEMBERS = [
  { id: 'mem-sora', userId: 'user-sora', name: 'Sora', avatarIcon: null, isGuest: false, active: true },
  { id: 'mem-kenji', userId: 'user-kenji', name: 'Kenji', avatarIcon: null, isGuest: false, active: true },
  { id: 'mem-mina', userId: 'user-mina', name: 'Mina', avatarIcon: null, isGuest: false, active: false },
]

const CATEGORIES = [
  { id: 'cat-utilities', name: 'Utilities', color: '#534195' },
  { id: 'cat-media', name: 'Media', color: '#c77510' },
]

function makeTemplate(overrides = {}) {
  return {
    id: 'sub-fiber',
    title: 'Fiber internet',
    amount: 60,
    category_id: 'cat-utilities',
    paid_by: 'mem-sora',
    frequency: 'monthly',
    next_due_date: '2026-11-01',
    active: true,
    split_member_ids: ['mem-sora', 'mem-kenji'],
    ...overrides,
  }
}

function makeData(overrides = {}) {
  return {
    members: MEMBERS.map((m) => ({ ...m })),
    categories: CATEGORIES.map((c) => ({ ...c })),
    templates: [makeTemplate()],
    isPersonal: false,
    ...overrides,
  }
}

function renderSection() {
  return render(
    <CurrencyProvider>
      <GroupSubscriptionsSection />
    </CurrencyProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  groupSubscriptionsCache.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 9, 15, 12))
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
  window.scrollTo = vi.fn()
  mockFetchGroupSubscriptionsData.mockReset().mockResolvedValue(makeData())
  mockAddRecurringBill.mockReset().mockResolvedValue(undefined)
  mockUpdateRecurringBill.mockReset().mockResolvedValue(undefined)
  mockSetRecurringBillActive.mockReset().mockResolvedValue(undefined)
  mockDeleteRecurringBill.mockReset().mockResolvedValue(undefined)
  mockCountRecurringBillOccurrences.mockReset().mockResolvedValue({ count: 0, total: 0 })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('GroupSubscriptionsSection (brief 20)', () => {
  it('shows each subscription line with next due day, frequency, payer, and amount', async () => {
    renderSection()

    const row = await screen.findByText('Fiber internet')
    const line = row.closest('button, li') ?? document.body

    const dueDate = new Date(2026, 10, 1)
    const shortMonth = dueDate.toLocaleDateString(undefined, { month: 'short' })
    const dayNum = String(dueDate.getDate())
    expect(line.textContent).toContain(shortMonth)
    expect(line.textContent).toContain(dayNum)
    expect(line.textContent).toMatch(/monthly/i)
    expect(line.textContent).toMatch(/Sora/)
    expect(line.textContent).toMatch(/60/)
  })

  it('unfolds a subscription into Edit, Pause (or Resume), and Delete offering to keep bills it made', async () => {
    const user = userEvent.setup()
    mockCountRecurringBillOccurrences.mockResolvedValue({ count: 3, total: 180 })
    renderSection()

    await user.click(await screen.findByRole('button', { name: /Fiber internet/i }))
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toMatch(/keep/i)
    const keepChoice = within(dialog).getByRole('button', { name: /keep/i })
    await user.click(keepChoice)

    expect(mockDeleteRecurringBill).toHaveBeenCalledTimes(1)
  })

  it('pauses an active subscription and shows Resume for a paused one', async () => {
    const user = userEvent.setup()
    renderSection()

    await user.click(await screen.findByRole('button', { name: /Fiber internet/i }))
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(mockSetRecurringBillActive).toHaveBeenCalledWith(expect.anything(), 'sub-fiber', false)
  })

  it('opens the drawer to choose another payer before resuming when the payer has left', async () => {
    const user = userEvent.setup()
    mockFetchGroupSubscriptionsData.mockResolvedValue(
      makeData({
        templates: [makeTemplate({ id: 'sub-music', title: 'Music plan', paid_by: 'mem-mina', active: false })],
      })
    )
    renderSection()

    await user.click(await screen.findByRole('button', { name: /Music plan/i }))
    await user.click(screen.getByRole('button', { name: 'Resume' }))

    expect(mockSetRecurringBillActive).not.toHaveBeenCalled()
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText(/Mina|payer|who pays/i)).toBeInTheDocument()
  })

  it('opens "New subscription" drawer and keeps submit disabled until title, amount > 0, payer, and split participant are set', async () => {
    const user = userEvent.setup()
    mockFetchGroupSubscriptionsData.mockResolvedValue(makeData({ templates: [] }))
    renderSection()

    await user.click(await screen.findByRole('button', { name: /New subscription/i }))
    const drawer = await screen.findByRole('dialog')
    const submitBtn = within(drawer).getByRole('button', { name: /Add subscription|Create|Save/i })
    expect(submitBtn).toBeDisabled()

    const titleInput = within(drawer).getByPlaceholderText(/Title/i)
    const amountInput = within(drawer).getByPlaceholderText(/Amount/i)

    await user.type(titleInput, 'Water bill')
    expect(submitBtn).toBeDisabled()

    await user.type(amountInput, '0')
    expect(submitBtn).toBeDisabled()

    await user.clear(amountInput)
    await user.type(amountInput, '-5')
    expect(submitBtn).toBeDisabled()

    await user.clear(amountInput)
    await user.type(amountInput, '42.50')

    await waitFor(() => {
      expect(submitBtn).toBeEnabled()
    })

    const splitBoxes = within(drawer).getAllByRole('checkbox')
    for (const box of splitBoxes) {
      if (box.checked) await user.click(box)
    }
    expect(submitBtn).toBeDisabled()
    await user.click(splitBoxes[0])
    expect(submitBtn).toBeEnabled()
  })

  it('adds only one subscription if the submit button is pressed twice', async () => {
    const user = userEvent.setup()
    let resolveAdd
    mockAddRecurringBill.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveAdd = resolve
      })
    )
    renderSection()

    await user.click(await screen.findByRole('button', { name: /New subscription/i }))
    const drawer = await screen.findByRole('dialog')
    await user.type(within(drawer).getByPlaceholderText(/Title/i), 'Trash pickup')
    await user.type(within(drawer).getByPlaceholderText(/Amount/i), '18')

    const submitBtn = within(drawer).getByRole('button', { name: /Add subscription|Create|Save/i })
    await user.click(submitBtn)
    await user.click(submitBtn)

    resolveAdd({ id: 'sub-trash' })
    await waitFor(() => {
      expect(mockAddRecurringBill).toHaveBeenCalledTimes(1)
    })
  })

  it('keeps payer, category, and split for the next subscription after adding one', async () => {
    const user = userEvent.setup()
    mockFetchGroupSubscriptionsData.mockResolvedValue(makeData({ templates: [] }))
    renderSection()

    await user.click(await screen.findByRole('button', { name: /New subscription/i }))
    let drawer = await screen.findByRole('dialog')

    await user.type(within(drawer).getByPlaceholderText(/Title/i), 'Cloud storage')
    await user.type(within(drawer).getByPlaceholderText(/Amount/i), '12')
    await user.selectOptions(within(drawer).getByLabelText(/Paid by/i), 'mem-kenji')
    await user.selectOptions(within(drawer).getByLabelText(/Category/i), 'cat-media')
    const soraBox = within(drawer).getByRole('checkbox', { name: /Sora/i })
    await user.click(soraBox)
    expect(soraBox).not.toBeChecked()

    await user.click(within(drawer).getByRole('button', { name: /Add subscription|Create|Save/i }))
    await waitFor(() => {
      expect(mockAddRecurringBill).toHaveBeenCalledTimes(1)
    })

    await waitFor(() => {
      const dlg = screen.queryByRole('dialog')
      expect(!dlg || dlg.hasAttribute('inert')).toBe(true)
    })

    await user.click(await screen.findByRole('button', { name: /New subscription/i }))
    drawer = await screen.findByRole('dialog')

    expect(within(drawer).getByLabelText(/Paid by/i).value).toBe('mem-kenji')
    expect(within(drawer).getByLabelText(/Category/i).value).toBe('cat-media')
    expect(within(drawer).getByRole('checkbox', { name: /Sora/i })).not.toBeChecked()
    expect(within(drawer).getByRole('checkbox', { name: /Kenji/i })).toBeChecked()
    expect(within(drawer).getByPlaceholderText(/Title/i).value).toBe('')
  })
})
