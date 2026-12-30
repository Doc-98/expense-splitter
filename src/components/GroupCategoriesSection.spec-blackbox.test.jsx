import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupCategoriesSection from './GroupCategoriesSection'
import { groupCategoriesCache } from '../lib/groupCategoriesCache'

const {
  mockFetchCategories,
  mockAddCategory,
  mockRenameCategory,
  mockDeleteCategory,
  mockUpdateCategoryColor,
} = vi.hoisted(() => ({
  mockFetchCategories: vi.fn(),
  mockAddCategory: vi.fn(),
  mockRenameCategory: vi.fn(),
  mockDeleteCategory: vi.fn(),
  mockUpdateCategoryColor: vi.fn(),
}))

vi.mock('../lib/categories', () => ({
  fetchCategories: mockFetchCategories,
  addCategory: mockAddCategory,
  renameCategory: mockRenameCategory,
  deleteCategory: mockDeleteCategory,
  updateCategoryColor: mockUpdateCategoryColor,
}))
vi.mock('react-router-dom', () => ({ useParams: () => ({ groupId: 'group-harbor' }) }))

const INITIAL_CATEGORIES = [
  { id: 'cat-market', name: 'Market', color: '#534195' },
  { id: 'cat-dining', name: 'Dining', color: '#c77510' },
]

function panelFor(toggle) {
  const id = toggle.getAttribute('aria-controls')
  return id ? document.getElementById(id) : toggle.parentElement
}

function colorButtons(container) {
  return Array.from(container.querySelectorAll('button')).filter(
    (el) => /choose color|color/i.test(el.getAttribute('aria-label') || '') || el.classList.contains('color-swatch')
  )
}

function getSelectedColorState(container) {
  const selected = container.querySelector('.selected, [aria-pressed="true"], [aria-checked="true"]')
  return selected ? selected.getAttribute('aria-label') || selected.getAttribute('title') || selected.outerHTML : null
}

let categoriesState

beforeEach(() => {
  localStorage.clear()
  groupCategoriesCache.clear()
  categoriesState = INITIAL_CATEGORIES.map((c) => ({ ...c }))
  mockFetchCategories.mockReset().mockImplementation(async () => categoriesState.map((c) => ({ ...c })))
  mockAddCategory.mockReset().mockImplementation(async (_groupId, name, color) => {
    const created = { id: `cat-${name.toLowerCase()}`, name, color }
    categoriesState = [...categoriesState, created]
    return created
  })
  mockRenameCategory.mockReset().mockResolvedValue(undefined)
  mockDeleteCategory.mockReset().mockImplementation(async (id) => {
    categoriesState = categoriesState.filter((c) => c.id !== id)
  })
  mockUpdateCategoryColor.mockReset().mockResolvedValue(undefined)
})

describe('GroupCategoriesSection (brief 19)', () => {
  it('renders each category collapsed and puts "Add a category" as the last line', async () => {
    render(<GroupCategoriesSection />)

    const marketBtn = await screen.findByRole('button', { name: 'Market' })
    const diningBtn = screen.getByRole('button', { name: 'Dining' })
    expect(marketBtn).toHaveAttribute('aria-expanded', 'false')
    expect(diningBtn).toHaveAttribute('aria-expanded', 'false')
    expect(panelFor(marketBtn)).toHaveAttribute('inert')
    expect(panelFor(diningBtn)).toHaveAttribute('inert')

    const addLine = screen.getByRole('button', { name: 'Add a category' })
    expect(
      diningBtn.compareDocumentPosition(addLine) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('unfolds a category into its name, colour choices, and Delete button', async () => {
    const user = userEvent.setup()
    render(<GroupCategoriesSection />)

    const marketToggle = await screen.findByRole('button', { name: 'Market' })
    await user.click(marketToggle)

    const panel = panelFor(marketToggle)
    expect(marketToggle).toHaveAttribute('aria-expanded', 'true')
    expect(panel).not.toHaveAttribute('inert')
    expect(within(panel).getByDisplayValue('Market')).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(colorButtons(panel).length).toBeGreaterThan(1)
  })

  it('saves a colour immediately on tap and reverts if saving fails', async () => {
    const user = userEvent.setup()
    render(<GroupCategoriesSection />)

    const marketToggle = await screen.findByRole('button', { name: 'Market' })
    await user.click(marketToggle)
    const panel = panelFor(marketToggle)
    const beforeSelected = getSelectedColorState(panel)

    const unselected = colorButtons(panel).find(
      (btn) =>
        !btn.classList.contains('selected') &&
        btn.getAttribute('aria-pressed') !== 'true' &&
        btn.getAttribute('aria-checked') !== 'true'
    )
    expect(unselected).toBeTruthy()

    await user.click(unselected)
    expect(mockUpdateCategoryColor).toHaveBeenCalledTimes(1)
    expect(mockUpdateCategoryColor).toHaveBeenCalledWith('cat-market', expect.any(String))

    const afterSuccess = getSelectedColorState(panel)
    expect(afterSuccess).not.toBe(beforeSelected)

    mockUpdateCategoryColor.mockRejectedValueOnce(new Error('Color save failed'))
    const another = colorButtons(panel).find(
      (btn) =>
        !btn.classList.contains('selected') &&
        btn.getAttribute('aria-pressed') !== 'true' &&
        btn.getAttribute('aria-checked') !== 'true' &&
        btn !== unselected
    )
    expect(another).toBeTruthy()

    await user.click(another)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(getSelectedColorState(panel)).toBe(afterSuccess)
  })

  it('asks before deleting a category and deletes only after confirming', async () => {
    const user = userEvent.setup()
    const confirmSpy = vi.spyOn(window, 'confirm')
    render(<GroupCategoriesSection />)

    const marketToggle = await screen.findByRole('button', { name: 'Market' })
    await user.click(marketToggle)
    const panel = panelFor(marketToggle)
    await user.click(within(panel).getByRole('button', { name: 'Delete' }))

    expect(confirmSpy).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: /Cancel/i }))
    expect(mockDeleteCategory).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Market' })).toBeInTheDocument()

    await user.click(within(panel).getByRole('button', { name: 'Delete' }))
    const confirmDialog = await screen.findByRole('dialog')
    await user.click(within(confirmDialog).getByRole('button', { name: /Delete/i }))

    expect(mockDeleteCategory).toHaveBeenCalledWith('cat-market')
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Market' })).not.toBeInTheDocument()
    })
    confirmSpy.mockRestore()
  })

  it('allows adding a category from the last line', async () => {
    const user = userEvent.setup()
    render(<GroupCategoriesSection />)

    await screen.findByRole('button', { name: 'Market' })
    const addControl = screen.getByRole('button', { name: 'Add a category' })
    await user.click(addControl)

    const addPanel = panelFor(addControl)
    const nameInput = within(addPanel).getByRole('textbox')
    await user.type(nameInput, 'Travel')
    const submitBtn =
      within(addPanel).queryByRole('button', { name: /add|save/i }) ||
      addPanel.querySelector('button[type="submit"]')
    await user.click(submitBtn)

    expect(mockAddCategory).toHaveBeenCalledWith('group-harbor', 'Travel', expect.any(String))
    expect(await screen.findByRole('button', { name: 'Travel' })).toBeInTheDocument()
  })
})
