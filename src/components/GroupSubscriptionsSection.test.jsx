import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupSubscriptionsSection from './GroupSubscriptionsSection'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupSubscriptionsCache } from '../lib/groupSubscriptionsCache'

// Same vi.hoisted() reasoning as every other lib-function-mocked suite —
// vi.mock() factories are hoisted above ordinary variable declarations.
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

// This component's own load() goes entirely through one combined lib
// function (fetchGroupSubscriptionsData — members/categories/templates/
// isPersonal in one shot), same boundary-mocking idea as every other
// lib-function suite in this file. Its five write actions
// (add/update/pause/delete/countOccurrences) are separate lib/recurringBills.js
// functions the component calls as `addRecurringBill(supabase, ...)` —
// each taking the raw `supabase` client as an explicit first argument
// rather than importing it internally — so `../supabaseClient` only needs
// a dummy object to satisfy that import; the mocked lib functions never
// actually touch it. CurrencyContext is wrapped for real, same reasoning
// as ItemRow.test.jsx/MultiPayerModal.test.jsx.
vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../lib/prefetchGroupSettings', () => ({ fetchGroupSubscriptionsData: mockFetchGroupSubscriptionsData }))
vi.mock('../lib/recurringBills', () => ({
  addRecurringBill: mockAddRecurringBill,
  updateRecurringBill: mockUpdateRecurringBill,
  setRecurringBillActive: mockSetRecurringBillActive,
  deleteRecurringBill: mockDeleteRecurringBill,
  countRecurringBillOccurrences: mockCountRecurringBillOccurrences,
}))
vi.mock('react-router-dom', () => ({ useParams: () => ({ groupId: 'group-1' }) }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))

function renderSection() {
  return render(
    <CurrencyProvider>
      <GroupSubscriptionsSection />
    </CurrencyProvider>
  )
}

const MEMBERS = [
  { id: 'member-alice', userId: 'user-me', name: 'Alice', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-bob', userId: 'user-bob', name: 'Bob', avatarIcon: null, isGuest: false, active: true },
]
const CATEGORIES = [{ id: 'cat-housing', name: 'Housing', color: '#534195' }]

function templateFixture(overrides = {}) {
  return {
    id: 'template-rent',
    title: 'Rent',
    amount: 1200,
    category_id: 'cat-housing',
    paid_by: 'member-alice',
    frequency: 'monthly',
    next_due_date: '2026-10-01',
    active: true,
    split_member_ids: ['member-alice', 'member-bob'],
    ...overrides,
  }
}

function dataFixture(overrides = {}) {
  return { members: MEMBERS, categories: CATEGORIES, templates: [templateFixture()], isPersonal: false, ...overrides }
}

// Unfolds a subscription, and gives back its line.
async function openRow(user, title = 'Rent') {
  const row = (await screen.findByText(title)).closest('li')
  await user.click(row.querySelector('.set-line'))
  return row
}
// The form is in a drawer, there once it's asked for.
async function openNew(user) {
  await screen.findByText('Rent')
  await user.click(screen.getByRole('button', { name: 'New subscription' }))
  return screen.getByRole('dialog', { name: 'New subscription' })
}
const formGone = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

beforeEach(() => {
  mockFetchGroupSubscriptionsData.mockReset().mockResolvedValue(dataFixture())
  mockAddRecurringBill.mockReset().mockResolvedValue(undefined)
  mockUpdateRecurringBill.mockReset().mockResolvedValue(undefined)
  mockSetRecurringBillActive.mockReset().mockResolvedValue(undefined)
  mockDeleteRecurringBill.mockReset().mockResolvedValue(undefined)
  mockCountRecurringBillOccurrences.mockReset().mockResolvedValue({ count: 0, total: 0 })
  // This component seeds its initial state straight from the shared,
  // module-level groupSubscriptionsCache — cleared here so a previous
  // test's load() can't leak into the next one's first render, same
  // reasoning as groupRosterCache/groupCategoriesCache elsewhere in this
  // suite.
  groupSubscriptionsCache.clear()
})

describe('GroupSubscriptionsSection — loading', () => {
  it('paints from groupSubscriptionsCache before the fetch even resolves', () => {
    groupSubscriptionsCache.set('group-1', dataFixture())
    mockFetchGroupSubscriptionsData.mockReturnValue(new Promise(() => {})) // never resolves this test

    renderSection()

    // No `await`/`findBy` — asserts the *first* render already has it,
    // seeded from the cache, not the still-pending fetch above.
    expect(screen.getByText('Rent')).toBeInTheDocument()
  })

  it('loads and lists a template with its amount, payer, frequency, and next due date', async () => {
    renderSection()

    expect(await screen.findByText('Rent')).toBeInTheDocument()
    const row = screen.getByText('Rent').closest('li')
    expect(row).toHaveTextContent('€1200.00')
    expect(row).toHaveTextContent('paid by Alice')
    expect(row).toHaveTextContent('Monthly')
    expect(row).toHaveTextContent(new Date('2026-10-01T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }))
    expect(mockFetchGroupSubscriptionsData).toHaveBeenCalledWith('group-1')
  })

  it('says a paused template is paused', async () => {
    mockFetchGroupSubscriptionsData.mockResolvedValue(dataFixture({ templates: [templateFixture({ active: false })] }))
    renderSection()

    const row = (await screen.findByText('Rent')).closest('li')
    expect(row).toHaveTextContent('Paused')
    expect(row).toHaveTextContent('It was next due on')
  })

  it("omits the payer segment for a personal space's subscriptions", async () => {
    mockFetchGroupSubscriptionsData.mockResolvedValue(dataFixture({ isPersonal: true }))
    renderSection()

    const row = (await screen.findByText('Rent')).closest('li')
    expect(row).not.toHaveTextContent('paid by')
  })
})

describe('GroupSubscriptionsSection — adding a subscription', () => {
  it('disables submit until a title and a positive amount are given', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    await openNew(user)

    expect(screen.getByRole('button', { name: 'Add subscription' })).toBeDisabled()
    await user.type(screen.getByPlaceholderText('Title (e.g. Rent)'), 'Gym')
    expect(screen.getByRole('button', { name: 'Add subscription' })).toBeDisabled()
    await user.type(screen.getByPlaceholderText('Amount'), '0')
    expect(screen.getByRole('button', { name: 'Add subscription' })).toBeDisabled() // zero isn't positive
    await user.clear(screen.getByPlaceholderText('Amount'))
    await user.type(screen.getByPlaceholderText('Amount'), '45')
    expect(screen.getByRole('button', { name: 'Add subscription' })).not.toBeDisabled()
  })

  it('defaults a new subscription to splitting with every current member', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    await openNew(user)

    // The default itself comes from a *second* effect, one keyed on
    // `members` rather than running inline with the load — so it lands in
    // a render pass after the one "Rent" (from `templates`, set in the
    // same load()) first appears in. `waitFor` rather than an immediate
    // assertion is what actually waits for that follow-up render instead
    // of racing it.
    await waitFor(() => {
      for (const chip of screen.getAllByRole('checkbox')) {
        expect(chip).toBeChecked()
      }
    })
  })

  it('submits a new subscription with the entered fields, then reloads', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    await openNew(user)

    await user.type(screen.getByPlaceholderText('Title (e.g. Rent)'), 'Gym')
    await user.type(screen.getByPlaceholderText('Amount'), '45')
    await user.selectOptions(screen.getByLabelText('Category'), 'cat-housing')
    await user.selectOptions(screen.getByLabelText('Repeats'), 'yearly')
    const startInput = screen.getByLabelText('Starting')
    await user.clear(startInput)
    await user.type(startInput, '2026-03-15')
    await user.click(screen.getByRole('button', { name: 'Add subscription' }))

    expect(mockAddRecurringBill).toHaveBeenCalledWith({}, 'group-1', 'user-me', {
      title: 'Gym',
      amount: 45,
      categoryId: 'cat-housing',
      paidBy: 'member-alice',
      splitMemberIds: ['member-alice', 'member-bob'],
      frequency: 'yearly',
      startDate: new Date('2026-03-15T00:00:00'),
    })
    await waitFor(() => expect(mockFetchGroupSubscriptionsData).toHaveBeenCalledTimes(2)) // initial load + reload
  })

  it('clears the title and amount on success, but keeps category/payer/split as they were', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    await openNew(user)

    await user.type(screen.getByPlaceholderText('Title (e.g. Rent)'), 'Gym')
    await user.type(screen.getByPlaceholderText('Amount'), '45')
    await user.selectOptions(screen.getByLabelText('Category'), 'cat-housing')
    await user.click(screen.getByRole('button', { name: 'Add subscription' }))
    await formGone()
    await openNew(user)

    expect(screen.getByPlaceholderText('Title (e.g. Rent)')).toHaveValue('')
    expect(screen.getByPlaceholderText('Amount')).toHaveValue('')
    expect(screen.getByLabelText('Category')).toHaveValue('cat-housing')
  })

  it('shows an error when adding fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockAddRecurringBill.mockRejectedValue(new Error('could not add subscription'))
    renderSection()
    await openNew(user)

    await user.type(screen.getByPlaceholderText('Title (e.g. Rent)'), 'Gym')
    await user.type(screen.getByPlaceholderText('Amount'), '45')
    await user.click(screen.getByRole('button', { name: 'Add subscription' }))

    expect(await screen.findByText('could not add subscription')).toBeInTheDocument()
  })

  it('adds one, however fast the button is tapped', async () => {
    const user = userEvent.setup({ delay: null })
    let added
    mockAddRecurringBill.mockReturnValue(new Promise((resolve) => (added = resolve)))
    renderSection()
    await openNew(user)
    await user.type(screen.getByPlaceholderText('Title (e.g. Rent)'), 'Gym')
    await user.type(screen.getByPlaceholderText('Amount'), '45{Enter}{Enter}')
    expect(screen.getByRole('button', { name: 'Add subscription' })).toBeDisabled()
    added()
    await formGone()
    expect(mockAddRecurringBill).toHaveBeenCalledOnce()
  })

  it('stays closed when closed while saving, and is blank for the next one', async () => {
    const user = userEvent.setup({ delay: null })
    let added
    mockAddRecurringBill.mockReturnValue(new Promise((resolve) => (added = resolve)))
    renderSection()
    await openNew(user)
    await user.type(screen.getByPlaceholderText('Title (e.g. Rent)'), 'Gym')
    await user.type(screen.getByPlaceholderText('Amount'), '45{Enter}')
    await user.keyboard('{Escape}')
    await formGone()
    await act(async () => added())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await openNew(user)
    expect(screen.getByPlaceholderText('Title (e.g. Rent)')).toHaveValue('')
  })

  it('keeps what was typed when the drawer is closed half way', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    await openNew(user)
    await user.type(screen.getByPlaceholderText('Title (e.g. Rent)'), 'Gym')
    await user.keyboard('{Escape}')
    await formGone()
    await openNew(user)
    expect(screen.getByPlaceholderText('Title (e.g. Rent)')).toHaveValue('Gym')
  })
})

describe('GroupSubscriptionsSection — editing', () => {
  it('pre-fills the form from the template, names the drawer, and hides frequency/start date', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Edit' }))

    expect(screen.getByRole('dialog', { name: 'Edit subscription' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Title (e.g. Rent)')).toHaveValue('Rent')
    expect(screen.getByPlaceholderText('Amount')).toHaveValue('1200')
    expect(screen.queryByLabelText('Repeats')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Starting')).not.toBeInTheDocument()
  })

  it('submits the edited fields via updateRecurringBill, then reloads and closes', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Edit' }))

    const titleInput = screen.getByPlaceholderText('Title (e.g. Rent)')
    await user.clear(titleInput)
    await user.type(titleInput, 'Rent (updated)')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(mockUpdateRecurringBill).toHaveBeenCalledWith({}, 'template-rent', {
      title: 'Rent (updated)',
      amount: 1200,
      categoryId: 'cat-housing',
      paidBy: 'member-alice',
      splitMemberIds: ['member-alice', 'member-bob'],
    })
    await waitFor(() => expect(mockFetchGroupSubscriptionsData).toHaveBeenCalledTimes(2))
    await formGone()
  })

  it('closing an edit saves nothing, and leaves a new one blank', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Edit' }))
    await user.keyboard('{Escape}')
    await formGone()

    expect(mockUpdateRecurringBill).not.toHaveBeenCalled()
    await openNew(user)
    expect(screen.getByPlaceholderText('Title (e.g. Rent)')).toHaveValue('')
  })

  it('shows an error when saving an edit fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockUpdateRecurringBill.mockRejectedValue(new Error('could not save changes'))
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Edit' }))
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('could not save changes')).toBeInTheDocument()
  })
})

describe('GroupSubscriptionsSection — pause/resume', () => {
  it('pauses an active template', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Pause' }))

    expect(mockSetRecurringBillActive).toHaveBeenCalledWith({}, 'template-rent', false)
  })

  it('shows "Resume" for a paused template, and resumes it on click', async () => {
    const user = userEvent.setup({ delay: null })
    mockFetchGroupSubscriptionsData.mockResolvedValue(dataFixture({ templates: [templateFixture({ active: false })] }))
    renderSection()
    const row = await openRow(user)
    expect(within(row).queryByText('Pause')).not.toBeInTheDocument()
    await user.click(within(row).getByRole('button', { name: 'Resume' }))

    expect(mockSetRecurringBillActive).toHaveBeenCalledWith({}, 'template-rent', true)
  })

  it('shows an error when pausing fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockSetRecurringBillActive.mockRejectedValue(new Error('could not pause subscription'))
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Pause' }))

    expect(await screen.findByText('could not pause subscription')).toBeInTheDocument()
  })
})

describe('GroupSubscriptionsSection — deleting', () => {
  it('shows how many bills a subscription has already created before confirming', async () => {
    const user = userEvent.setup({ delay: null })
    mockCountRecurringBillOccurrences.mockResolvedValue({ count: 3, total: 3600 })
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Delete' }))

    expect(mockCountRecurringBillOccurrences).toHaveBeenCalledWith({}, 'template-rent')
    expect(await screen.findByText(/already created 3 bills \(totaling €3600.00\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete the bills too' })).toBeInTheDocument()
  })

  it("says a subscription hasn't created any bills yet, and hides the delete-bills-too option", async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Delete' }))

    expect(await screen.findByText("This subscription hasn't created any bills yet.")).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete the bills too' })).not.toBeInTheDocument()
  })

  it('cancels without deleting anything', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))

    expect(mockDeleteRecurringBill).not.toHaveBeenCalled()
    expect(screen.queryByText(/hasn't created any bills yet/)).not.toBeInTheDocument()
  })

  it('deletes just the template on "Keep the bills", then reloads', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Keep the bills' }))

    expect(mockDeleteRecurringBill).toHaveBeenCalledWith({}, 'template-rent', false)
    await waitFor(() => expect(mockFetchGroupSubscriptionsData).toHaveBeenCalledTimes(2))
  })

  it('deletes the template and its bills on "Delete the bills too"', async () => {
    const user = userEvent.setup({ delay: null })
    mockCountRecurringBillOccurrences.mockResolvedValue({ count: 3, total: 3600 })
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete the bills too' }))

    expect(mockDeleteRecurringBill).toHaveBeenCalledWith({}, 'template-rent', true)
  })

  it('shows an error when the occurrence count lookup fails, without opening the modal', async () => {
    const user = userEvent.setup({ delay: null })
    mockCountRecurringBillOccurrences.mockRejectedValue(new Error('could not check bills'))
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Delete' }))

    expect(await screen.findByText('could not check bills')).toBeInTheDocument()
    expect(screen.queryByText(/hasn't created any bills yet/)).not.toBeInTheDocument()
  })

  it('shows an error and keeps the confirmation open when deleting fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockDeleteRecurringBill.mockRejectedValue(new Error('could not delete subscription'))
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Keep the bills' }))

    expect(await within(screen.getByRole('dialog')).findByText('could not delete subscription')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Keep the bills' })).toBeInTheDocument() // modal still open
  })
})

describe('GroupSubscriptionsSection — payer who has left', () => {
  // Carol isn't in `members` (only people still in the group are).
  const leftFixture = (overrides) =>
    dataFixture({ templates: [templateFixture({ paid_by: 'member-carol', ...overrides })] })

  it('says a paused subscription was paused because its payer left', async () => {
    mockFetchGroupSubscriptionsData.mockResolvedValue(leftFixture({ active: false }))
    renderSection()
    const row = (await screen.findByText('Rent')).closest('li')
    expect(row).toHaveTextContent('paid by someone who has left')
    expect(row).toHaveTextContent('Paused because its payer left the group. Choose a new payer, then resume.')
  })

  it('warns that an active one will pause when next due', async () => {
    mockFetchGroupSubscriptionsData.mockResolvedValue(leftFixture({ active: true }))
    renderSection()
    const row = (await screen.findByText('Rent')).closest('li')
    expect(row).toHaveTextContent('it will pause when it’s next due')
    expect(row).not.toHaveTextContent('Paused because')
  })

  it("doesn't flag anything while the payer is still in the group", async () => {
    mockFetchGroupSubscriptionsData.mockResolvedValue(dataFixture({ templates: [templateFixture({ active: false })] }))
    renderSection()
    const row = (await screen.findByText('Rent')).closest('li')
    expect(row).not.toHaveTextContent(/left/)
  })

  it('asks for a new payer instead of resuming, and needs one picked before saving', async () => {
    const user = userEvent.setup({ delay: null })
    mockFetchGroupSubscriptionsData.mockResolvedValue(leftFixture({ active: false }))
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Resume' }))

    expect(mockSetRecurringBillActive).not.toHaveBeenCalled()
    expect(screen.getByText(/paused because the person paying for it left the group/)).toBeInTheDocument()
    const save = screen.getByRole('button', { name: 'Save changes' })
    expect(save).toBeDisabled()
    expect(screen.getByText('Choose who pays and who splits it to continue')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: /Paid by/ })).toHaveValue('')

    await user.selectOptions(screen.getByRole('combobox', { name: /Paid by/ }), 'member-bob')
    await user.click(save)
    expect(mockUpdateRecurringBill).toHaveBeenCalledWith({}, 'template-rent', expect.objectContaining({ paidBy: 'member-bob' }))
  })
})

describe('GroupSubscriptionsSection — one after another', () => {
  const titleIn = (drawer) => within(drawer).getByPlaceholderText(/Title/)
  const fill = async (user, drawer, title) => {
    await user.type(titleIn(drawer), title)
    await user.type(within(drawer).getByPlaceholderText(/Amount/), '10')
    await user.click(within(drawer).getByRole('button', { name: 'Add subscription' }))
  }
  const slowAdd = () => {
    const add = {}
    mockAddRecurringBill.mockReturnValueOnce(new Promise((resolve, reject) => Object.assign(add, { resolve, reject })))
    return add
  }

  it('leaves the next one alone when a slow one is added', async () => {
    const user = userEvent.setup()
    renderSection()
    const add = slowAdd()
    await fill(user, await openNew(user), 'Gym')
    await user.keyboard('{Escape}')
    await formGone()
    const next = await openNew(user)
    expect(titleIn(next)).toHaveValue('')
    await user.type(titleIn(next), 'Music')
    await act(async () => add.resolve())
    expect(titleIn(next)).toHaveValue('Music')
    expect(next).toBeInTheDocument()
  })

  it('has what was typed again when adding it fails after closing', async () => {
    const user = userEvent.setup()
    renderSection()
    const add = slowAdd()
    await fill(user, await openNew(user), 'Gym')
    await user.keyboard('{Escape}')
    await formGone()
    await act(async () => add.reject(new Error('no connection')))
    expect(screen.getByText('Gym wasn’t saved: no connection')).toBeInTheDocument()
    expect(titleIn(await openNew(user))).toHaveValue('Gym')
  })
})

describe('GroupSubscriptionsSection — while an earlier one is still being saved', () => {
  it('keeps the next one’s draft when it is closed too, and says which one failed', async () => {
    const user = userEvent.setup()
    let fail
    mockUpdateRecurringBill.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
    renderSection()
    const row = await openRow(user)
    await user.click(within(row).getByRole('button', { name: 'Edit' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save changes' }))
    await user.keyboard('{Escape}')
    await formGone()
    await user.type(within(await openNew(user)).getByPlaceholderText(/Title/), 'Gym')
    await user.keyboard('{Escape}')
    await formGone()
    const next = await openNew(user)
    expect(within(next).getByPlaceholderText(/Title/)).toHaveValue('Gym')
    await act(async () => fail(new Error('no connection')))
    expect(within(next).getByText('Rent wasn’t saved: no connection')).toBeInTheDocument()
    expect(within(next).getByPlaceholderText(/Title/)).toHaveValue('Gym')
  })
})

describe('GroupSubscriptionsSection — offline', () => {
  beforeEach(() => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false))
  afterEach(() => vi.restoreAllMocks())

  it('unfolds to be read, with nothing to change', async () => {
    groupSubscriptionsCache.set('group-1', dataFixture())
    const user = userEvent.setup()
    renderSection()
    const row = await openRow(user)
    expect(row.querySelector('.set-line')).toHaveAttribute('aria-expanded', 'true')
    for (const name of ['Edit', 'Pause', 'Delete']) expect(within(row).getByRole('button', { name })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'New subscription' })).toBeDisabled()
  })
})
