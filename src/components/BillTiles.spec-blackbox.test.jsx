import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BillTiles from './BillTiles'
import PayerDrawer from './PayerDrawer'
import { CurrencyProvider } from '../context/CurrencyProvider'

const MEMBERS = [
  { id: 'you', name: 'You', active: true, avatarIcon: 'smile' },
  { id: 'marta', name: 'Marta', active: true, avatarIcon: 'star' },
  { id: 'luca', name: 'Luca', active: true, avatarIcon: 'heart' },
]
const CATEGORIES = [
  { id: 'c1', name: 'Groceries', color: '#534195' },
  { id: 'c2', name: 'Dining', color: '#b44a2f' },
]
const nameOf = (id) => MEMBERS.find((m) => m.id === id)?.name ?? id

function installReducedMotion() {
  window.matchMedia = (query) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })
}

function renderTiles(over = {}) {
  const props = {
    members: MEMBERS,
    nameOf,
    categories: CATEGORIES,
    categoryId: null,
    onCategory: vi.fn(),
    payers: { ids: ['you'], typed: {} },
    total: 48,
    onPayers: vi.fn(),
    date: '2026-12-29',
    onDate: vi.fn(),
    note: '',
    onNote: vi.fn(),
    loading: false,
    disabled: false,
    ...over,
  }
  const view = render(
    <CurrencyProvider>
      <BillTiles {...props} />
    </CurrencyProvider>
  )
  return { ...view, props, user: userEvent.setup({ delay: null }) }
}

function renderPayerDrawer(over = {}) {
  const props = {
    members: MEMBERS,
    nameOf,
    choice: { ids: ['you'], typed: {} },
    total: 48,
    onChange: vi.fn(),
    onClose: vi.fn(),
    ...over,
  }
  const view = render(
    <CurrencyProvider>
      <PayerDrawer {...props} />
    </CurrencyProvider>
  )
  return { ...view, props, user: userEvent.setup({ delay: null }) }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.setSystemTime(new Date(2026, 11, 29, 12, 0, 0))
  installReducedMotion()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('BillTiles (black-box)', () => {
  it('renders Details group with Category, Paid by, Date and Note buttons', () => {
    renderTiles()
    const group = screen.getByRole('group', { name: 'Details' })
    expect(within(group).getByRole('button', { name: /^Category/ })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: /^Paid by/ })).toHaveTextContent('You')
    expect(within(group).getByRole('button', { name: /^Date/ })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: /^Note/ })).toBeInTheDocument()
  })

  it('omits Paid by when payers is null (Personal space)', () => {
    renderTiles({ payers: null })
    expect(screen.queryByRole('button', { name: /^Paid by/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Category/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Date/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Note/ })).toBeInTheDocument()
  })

  it('formats Paid by tile for 1, 2 and 3+ payers', () => {
    const { rerender } = renderTiles({ payers: { ids: ['you'], typed: {} } })
    expect(screen.getByRole('button', { name: /^Paid by/ })).toHaveTextContent('You')

    rerender(
      <CurrencyProvider>
        <BillTiles
          members={MEMBERS}
          nameOf={nameOf}
          categories={CATEGORIES}
          categoryId={null}
          onCategory={vi.fn()}
          payers={{ ids: ['you', 'marta'], typed: {} }}
          total={48}
          onPayers={vi.fn()}
          date="2026-12-29"
          onDate={vi.fn()}
          note=""
          onNote={vi.fn()}
        />
      </CurrencyProvider>
    )
    expect(screen.getByRole('button', { name: /^Paid by/ })).toHaveTextContent('You and Marta')

    rerender(
      <CurrencyProvider>
        <BillTiles
          members={MEMBERS}
          nameOf={nameOf}
          categories={CATEGORIES}
          categoryId={null}
          onCategory={vi.fn()}
          payers={{ ids: ['you', 'marta', 'luca'], typed: {} }}
          total={48}
          onPayers={vi.fn()}
          date="2026-12-29"
          onDate={vi.fn()}
          note=""
          onNote={vi.fn()}
        />
      </CurrencyProvider>
    )
    expect(screen.getByRole('button', { name: /^Paid by/ })).toHaveTextContent('3 people')
  })

  it('opens Category wheel with "No category" first, commits on Done, and restores focus', async () => {
    const { user, props } = renderTiles()
    const tile = screen.getByRole('button', { name: /^Category/ })
    await user.click(tile)

    const listbox = screen.getByRole('listbox')
    const options = within(listbox).getAllByRole('option')
    expect(options[0]).toHaveTextContent('No category')

    await user.click(within(listbox).getByRole('option', { name: 'Groceries' }))
    expect(props.onCategory).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(props.onCategory).toHaveBeenCalledWith('c1')
    await waitFor(() => expect(tile).toHaveFocus())
  })

  it('commits Category choice on Escape using arrow keys and returns focus to tile', async () => {
    const { user, props } = renderTiles()
    const tile = screen.getByRole('button', { name: /^Category/ })
    await user.click(tile)

    const listbox = screen.getByRole('listbox')
    listbox.focus()
    await user.keyboard('{ArrowDown}{Escape}')

    expect(props.onCategory).toHaveBeenCalledWith('c1')
    await waitFor(() => expect(tile).toHaveFocus())
  })

  it('opens Date wheel starting Today / Yesterday / Sat 26 Dec and switches to Monday-Sunday calendar', async () => {
    const { user, props } = renderTiles({ date: '2026-12-29' })
    const tile = screen.getByRole('button', { name: /^Date/ })
    await user.click(tile)

    const listbox = screen.getByRole('listbox')
    expect(within(listbox).getByRole('option', { name: 'Today' })).toBeInTheDocument()
    expect(within(listbox).getByRole('option', { name: 'Yesterday' })).toBeInTheDocument()
    expect(within(listbox).getByRole('option', { name: 'Sat 26 Dec' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Open calendar' }))
    // Calendar header should start with Monday and end with Sunday.
    expect(screen.getByText(/^Mo/i)).toBeInTheDocument()
    expect(screen.getByText(/^Su/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '25 December 2026' }))
    expect(props.onDate).toHaveBeenCalledWith('2026-12-25')
    await waitFor(() => expect(tile).toHaveFocus())
  })

  it('includes a chosen date outside the 60-day wheel window', async () => {
    const { user } = renderTiles({ date: '2025-05-10' })
    await user.click(screen.getByRole('button', { name: /^Date/ }))
    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(options.some((o) => o.textContent?.includes('10 May'))).toBe(true)
  })

  it('opens Note drawer and commits the edited text on close', async () => {
    const { user, props } = renderTiles({ note: '' })
    const tile = screen.getByRole('button', { name: /^Note/ })
    await user.click(tile)

    const input = screen.getByRole('textbox')
    await user.type(input, 'Split taxi')
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(props.onNote).toHaveBeenCalledWith('Split taxi')
    await waitFor(() => expect(tile).toHaveFocus())
  })

  it('disables tiles when disabled is true, and Paid by/Category when loading is true', () => {
    const { rerender } = renderTiles({ disabled: true })
    for (const btn of screen.getAllByRole('button')) expect(btn).toBeDisabled()

    rerender(
      <CurrencyProvider>
        <BillTiles
          members={MEMBERS}
          nameOf={nameOf}
          categories={CATEGORIES}
          categoryId={null}
          onCategory={vi.fn()}
          payers={{ ids: ['you'], typed: {} }}
          total={48}
          onPayers={vi.fn()}
          date="2026-12-29"
          onDate={vi.fn()}
          note=""
          onNote={vi.fn()}
          loading
        />
      </CurrencyProvider>
    )
    expect(screen.getByRole('button', { name: /^Paid by/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /^Category/ })).toBeDisabled()
  })
})

describe('PayerDrawer (black-box)', () => {
  it('closes immediately when one person is tapped in single-payer mode', async () => {
    const { user, props } = renderPayerDrawer()
    await user.click(screen.getByRole('button', { name: /Marta/ }))
    await waitFor(() => expect(props.onChange).toHaveBeenCalledWith({ ids: ['marta'], typed: {} }))
    expect(props.onClose).toHaveBeenCalled()
  })

  it('keeps drawer open in multi-payer mode, refuses removing the last person, and tracks amounts', async () => {
    const { user, props } = renderPayerDrawer({ total: 48 })
    await user.click(screen.getByRole('button', { name: 'More than one person paid' }))
    expect(props.onClose).not.toHaveBeenCalled()
    expect(screen.getByText('Tap everyone who paid.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Marta/ }))
    expect(screen.getByRole('button', { name: /Marta/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('What You paid')).toBeInTheDocument()
    expect(screen.getByLabelText('What Marta paid')).toBeInTheDocument()

    // Trying to remove Marta then You should leave one person selected.
    await user.click(screen.getByRole('button', { name: /Marta/ }))
    expect(screen.queryByLabelText('What Marta paid')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /You/ }))
    expect(screen.getByRole('button', { name: /You/ })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: /Marta/ }))
    await user.type(screen.getByLabelText('What You paid'), '10')
    await user.type(screen.getByLabelText('What Marta paid'), '10')
    expect(screen.getByText('€28.00 still to share out.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()

    await user.clear(screen.getByLabelText('What Marta paid'))
    await user.type(screen.getByLabelText('What Marta paid'), '40')
    expect(screen.getByText('€2.00 too much.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()

    // Pressing Escape while unbalanced must not save the broken split.
    await user.keyboard('{Escape}')
    expect(props.onChange).not.toHaveBeenCalled()
    expect(props.onClose).toHaveBeenCalled()
  })

  it('shows the no-total hint for multiple payers when total is 0', async () => {
    const { user } = renderPayerDrawer({ total: 0, choice: { ids: ['you', 'marta'], typed: {} } })
    expect(screen.getByText('Split equally between them, once the bill has a total.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Only one person paid' }))
    expect(screen.getByText('Tap everyone who paid.')).toBeInTheDocument()
  })

  it('accepts balanced sum expressions and commits on Done', async () => {
    const { user, props } = renderPayerDrawer({ total: 48, choice: { ids: ['you', 'marta'], typed: {} } })
    await user.type(screen.getByLabelText('What You paid'), '10+5')
    expect(screen.getByText('Adds up to €48.00.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(props.onChange).toHaveBeenCalledWith({ ids: ['you', 'marta'], typed: { you: '10+5' } })
    expect(props.onClose).toHaveBeenCalled()
  })
})
