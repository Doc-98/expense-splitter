import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupCategoriesSection from './GroupCategoriesSection'
import { groupCategoriesCache } from '../lib/groupCategoriesCache'


// Answers the app's own confirm sheet (see useConfirm).
const answerSheet = (user, name) => user.click(within(screen.getByRole('dialog')).getByRole('button', { name }))

// Same vi.hoisted() reasoning as the other lib-function-mocked suites —
// vi.mock() factories are hoisted above ordinary variable declarations.
const { mockFetchCategories, mockAddCategory, mockRenameCategory, mockDeleteCategory, mockUpdateCategoryColor } =
  vi.hoisted(() => ({
    mockFetchCategories: vi.fn(),
    mockAddCategory: vi.fn(),
    mockRenameCategory: vi.fn(),
    mockDeleteCategory: vi.fn(),
    mockUpdateCategoryColor: vi.fn(),
  }))

// This component never touches Supabase directly at all — every read/write
// goes through lib/categories.js — so the mock boundary is that module, same
// lib-function pattern as GroupPeopleSection.test.jsx. The preset
// palette ColorSwatchPicker renders comes from lib/categoryPalette.js,
// which has no Supabase import, so it's used for real rather than mocked.
vi.mock('../lib/categories', () => ({
  fetchCategories: mockFetchCategories,
  addCategory: mockAddCategory,
  renameCategory: mockRenameCategory,
  deleteCategory: mockDeleteCategory,
  updateCategoryColor: mockUpdateCategoryColor,
}))
vi.mock('react-router-dom', () => ({ useParams: () => ({ groupId: 'group-1' }) }))

function categoriesFixture() {
  return [
    { id: 'cat-groceries', name: 'Groceries', color: '#534195' },
    { id: 'cat-eating-out', name: 'Eating out', color: '#c77510' },
  ]
}

const line = (name) => screen.getByRole('button', { name })
const findLine = (name) => screen.findByRole('button', { name })

// Unfolds a category, and gives back what's in it.
async function openRow(user, name) {
  await user.click(await findLine(name))
  return line(name).closest('li')
}

// Unfolds "Add a category", and gives back its form.
async function openNew(user) {
  await findLine('Groceries')
  await user.click(screen.getByRole('button', { name: 'Add a category' }))
  return screen.getByLabelText('Name of the new category').closest('form')
}
const newName = () => screen.getByLabelText('Name of the new category')

beforeEach(() => {
  mockFetchCategories.mockReset().mockResolvedValue(categoriesFixture())
  mockAddCategory.mockReset().mockResolvedValue({ id: 'cat-new', name: 'Health', color: '#a52030' })
  mockRenameCategory.mockReset().mockResolvedValue(undefined)
  mockDeleteCategory.mockReset().mockResolvedValue(undefined)
  mockUpdateCategoryColor.mockReset().mockResolvedValue(undefined)
  // Same reasoning as groupRosterCache.clear() elsewhere — this component
  // seeds its initial state straight from the shared, module-level
  // groupCategoriesCache, so a previous test's load() would otherwise leak
  // into this one's first render.
  groupCategoriesCache.clear()
})

describe('GroupCategoriesSection — loading', () => {
  it('paints from groupCategoriesCache before the fetch even resolves', () => {
    groupCategoriesCache.set('group-1', categoriesFixture())
    mockFetchCategories.mockReturnValue(new Promise(() => {})) // never resolves this test

    render(<GroupCategoriesSection />)

    // No `await`/`findBy` — asserts the *first* render already has it,
    // seeded from the cache, not the still-pending fetch above.
    expect(line('Groceries')).toBeInTheDocument()
  })

  it('loads and lists categories, then caches them', async () => {
    render(<GroupCategoriesSection />)

    expect(await findLine('Groceries')).toBeInTheDocument()
    expect(line('Eating out')).toBeInTheDocument()
    expect(mockFetchCategories).toHaveBeenCalledWith('group-1')
    expect(groupCategoriesCache.get('group-1')).toEqual(categoriesFixture())
  })

  it('shows an error, keeping the cached list, when loading fails', async () => {
    groupCategoriesCache.set('group-1', categoriesFixture())
    mockFetchCategories.mockRejectedValue({ message: 'Failed to fetch' })
    render(<GroupCategoriesSection />)

    expect(await screen.findByText(/Couldn't load categories/)).toBeInTheDocument()
    expect(line('Groceries')).toBeInTheDocument()
  })
})

describe('GroupCategoriesSection — add category', () => {
  it('disables submit until a name is entered', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupCategoriesSection />)
    await openNew(user)

    expect(screen.getByRole('button', { name: 'Add category' })).toBeDisabled()
    await user.type(newName(), 'Health')
    expect(screen.getByRole('button', { name: 'Add category' })).not.toBeDisabled()
  })

  it('adds a category with the default preset color, then reloads', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupCategoriesSection />)
    await openNew(user)

    await user.type(newName(), 'Health')
    await user.click(screen.getByRole('button', { name: 'Add category' }))

    expect(mockAddCategory).toHaveBeenCalledWith('group-1', 'Health', '#534195')
    expect(newName()).toHaveValue('') // cleared on success
    expect(screen.getByRole('button', { name: 'Add a category' })).toHaveAttribute('aria-expanded', 'false')
    await waitForCallCount(mockFetchCategories, 2) // initial load + reload after add
  })

  it('adds a category with a chosen preset color', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupCategoriesSection />)
    const form = await openNew(user)

    await user.click(within(form).getByLabelText('Choose color #a52030'))
    await user.type(newName(), 'Health')
    await user.click(screen.getByRole('button', { name: 'Add category' }))

    expect(mockAddCategory).toHaveBeenCalledWith('group-1', 'Health', '#a52030')
  })

  it('shows an error and keeps the typed name when adding fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockAddCategory.mockRejectedValue(new Error('could not add category'))
    render(<GroupCategoriesSection />)
    await openNew(user)

    await user.type(newName(), 'Health')
    await user.click(screen.getByRole('button', { name: 'Add category' }))

    expect(await screen.findByText('could not add category')).toBeInTheDocument()
    expect(newName()).toHaveValue('Health')
  })
})

describe('GroupCategoriesSection — rename', () => {
  it('renames a category with the arrow, there once the name is different, then reloads', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupCategoriesSection />)
    const row = await openRow(user, 'Groceries')
    const save = within(row).getByRole('button', { name: "Save Groceries's name" })
    const input = within(row).getByLabelText('Name')
    expect(save).toBeDisabled()
    await user.clear(input)
    expect(save).toBeDisabled()
    await user.type(input, ' Supermarket ')
    await user.click(save)

    expect(mockRenameCategory).toHaveBeenCalledWith('cat-groceries', 'Supermarket')
    await waitForCallCount(mockFetchCategories, 2)
  })

  it('shows an error, and keeps the new name to try again, when renaming fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockRenameCategory.mockRejectedValue(new Error('could not rename category'))
    render(<GroupCategoriesSection />)
    const row = await openRow(user, 'Groceries')
    const input = within(row).getByLabelText('Name')
    await user.type(input, '!{Enter}')

    expect(await screen.findByText('could not rename category')).toBeInTheDocument()
    expect(input).toHaveValue('Groceries!')
  })
})

describe('GroupCategoriesSection — color change', () => {
  it('applies a color change optimistically, before the write resolves', async () => {
    const user = userEvent.setup({ delay: null })
    mockUpdateCategoryColor.mockReturnValue(new Promise(() => {})) // never resolves this test
    render(<GroupCategoriesSection />)
    const row = await openRow(user, 'Groceries')

    await user.click(within(row).getByLabelText('Choose color #c77510'))

    expect(mockUpdateCategoryColor).toHaveBeenCalledWith('cat-groceries', '#c77510')
    expect(within(row).getByLabelText('Choose color #c77510')).toHaveClass('selected')
  })

  it('reverts the color and shows an error when the write fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockUpdateCategoryColor.mockRejectedValue(new Error('could not change color'))
    render(<GroupCategoriesSection />)
    const row = await openRow(user, 'Groceries')

    await user.click(within(row).getByLabelText('Choose color #c77510'))

    expect(await screen.findByText('could not change color')).toBeInTheDocument()
    expect(within(row).getByLabelText('Choose color #534195')).toHaveClass('selected') // reverted
  })
})

describe('GroupCategoriesSection — delete', () => {
  it('deletes a category on confirm, then reloads', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupCategoriesSection />)
    const row = await openRow(user, 'Groceries')

    await user.click(within(row).getByRole('button', { name: 'Delete' }))
    await answerSheet(user, 'Delete')

    expect(mockDeleteCategory).toHaveBeenCalledWith('cat-groceries')
    await waitForCallCount(mockFetchCategories, 2)
  })

  it('does not delete when the sheet is cancelled', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupCategoriesSection />)
    const row = await openRow(user, 'Groceries')

    await user.click(within(row).getByRole('button', { name: 'Delete' }))
    await answerSheet(user, 'Cancel')

    expect(mockDeleteCategory).not.toHaveBeenCalled()
  })

  it('shows an error when deleting fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockDeleteCategory.mockRejectedValue(new Error('could not delete category'))
    render(<GroupCategoriesSection />)
    const row = await openRow(user, 'Groceries')

    await user.click(within(row).getByRole('button', { name: 'Delete' }))
    await answerSheet(user, 'Delete')

    expect(await screen.findByText('could not delete category')).toBeInTheDocument()
  })
})

// mockFetchCategories fires again (fire-and-forget, not awaited by the
// component) after every add/rename/delete — waitFor-style helper so those
// tests don't need to import waitFor just for a call-count check.
async function waitForCallCount(mockFn, count) {
  await vi.waitFor(() => expect(mockFn).toHaveBeenCalledTimes(count))
}

describe('GroupCategoriesSection — offline', () => {
  beforeEach(() => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false))
  afterEach(() => vi.restoreAllMocks())

  it('unfolds to be read, with nothing to change', async () => {
    groupCategoriesCache.set('group-1', categoriesFixture())
    const user = userEvent.setup()
    render(<GroupCategoriesSection />)
    const row = await openRow(user, 'Groceries')
    expect(line('Groceries')).toHaveAttribute('aria-expanded', 'true')
    const [, ...inside] = row.querySelectorAll('button, input')
    expect(inside.length).toBeGreaterThan(8)
    for (const control of inside) expect(control).toBeDisabled()
    expect(line('Add a category')).toBeDisabled()
  })
})

it('deletes nothing when the connection went while it was asking', async () => {
  const user = userEvent.setup()
  render(<GroupCategoriesSection />)
  const row = await openRow(user, 'Groceries')
  await user.click(within(row).getByRole('button', { name: 'Delete' }))
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  await answerSheet(user, 'Delete')
  expect(await screen.findByText(/You're offline/)).toBeInTheDocument()
  expect(mockDeleteCategory).not.toHaveBeenCalled()
  online.mockRestore()
})
