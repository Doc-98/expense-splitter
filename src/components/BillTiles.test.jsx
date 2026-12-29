import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import BillTiles from './BillTiles'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { dayName, today } from '../lib/dayWords'
import { onePayer } from '../lib/payerSplit'

const MEMBERS = ['a', 'b', 'c'].map((id, i) => ({ id, name: ['Alex', 'Marta', 'Luca'][i], active: true }))
const CATEGORIES = [
  { id: 'c1', name: 'Groceries', color: 'green' },
  { id: 'c2', name: 'Travel', color: 'blue' },
]
const nameOf = (id) => (id === 'a' ? 'You' : MEMBERS.find((m) => m.id === id).name)
const change = { onCategory: vi.fn(), onPayers: vi.fn(), onDate: vi.fn(), onNote: vi.fn() }
const show = (props = {}) =>
  render(
    <CurrencyProvider>
      <BillTiles
        members={MEMBERS}
        nameOf={nameOf}
        categories={CATEGORIES}
        categoryId={null}
        payers={onePayer('a')}
        total={60}
        date={today()}
        note=""
        {...change}
        {...props}
      />
    </CurrencyProvider>
  )
const open = (name) => {
  screen.getByRole('button', { name }).focus()
  fireEvent.click(screen.getByRole('button', { name }))
  return within(screen.getByRole('dialog'))
}
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

beforeEach(() => Object.values(change).forEach((fn) => fn.mockReset()))

describe('the four details of a bill', () => {
  it('says what each one is, without the payer where nobody else could pay', () => {
    const { unmount } = show({ categoryId: 'c1', note: 'Table 5' })
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toHaveLength(4)
    for (const name of ['Category Groceries', 'Paid by You', 'Date Today', 'Note Table 5']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
    unmount()
    show({ payers: null })
    expect(screen.queryByRole('button', { name: /^Paid by/ })).toBeNull()
  })

  it('turns the category wheel with the arrow keys, not past its ends, and passes it on when done', async () => {
    show({ categoryId: 'c1' })
    const wheel = open('Category Groceries').getByRole('listbox')
    expect(wheel).toHaveFocus()
    expect(within(wheel).getAllByRole('option').map((o) => o.textContent)).toEqual(['No category', 'Groceries', 'Travel'])
    expect(within(wheel).getByRole('option', { selected: true })).toHaveTextContent('Groceries')
    fireEvent.keyDown(wheel, { key: 'ArrowDown' })
    fireEvent.keyDown(wheel, { key: 'ArrowDown' })
    expect(within(wheel).getByRole('option', { selected: true })).toHaveTextContent('Travel')
    fireEvent.keyDown(wheel, { key: 'Home' })
    expect(within(wheel).getByRole('option', { selected: true })).toHaveTextContent('No category')
    expect(change.onCategory).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await gone()
    expect(change.onCategory).toHaveBeenCalledExactlyOnceWith(null)
  })

  it('picks one payer with one tap and closes', async () => {
    show()
    fireEvent.click(open('Paid by You').getByRole('button', { name: 'Marta' }))
    await gone()
    expect(change.onPayers).toHaveBeenCalledExactlyOnceWith({ ids: ['b'], typed: {} })
    expect(screen.getByRole('button', { name: 'Paid by You' })).toHaveFocus()
  })

  it('opens the calendar for a day the wheel is far from', async () => {
    show({ date: '2025-03-10' })
    const drawer = open(`Date ${dayName('2025-03-10')}`)
    fireEvent.click(drawer.getByRole('button', { name: 'Open calendar' }))
    expect(drawer.getByText('March 2025')).toBeInTheDocument()
    expect(drawer.getByRole('button', { name: '10 March 2025' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(drawer.getByRole('button', { name: 'Previous month' }))
    fireEvent.click(drawer.getByRole('button', { name: '28 February 2025' }))
    await gone()
    expect(change.onDate).toHaveBeenCalledWith('2025-02-28')
  })

  it('closes with Escape, going back to what opened it', async () => {
    show()
    open('Note Add a note')
    fireEvent.keyDown(document, { key: 'Escape' })
    await gone()
    expect(screen.getByRole('button', { name: 'Note Add a note' })).toHaveFocus()
  })

  it('has no day ahead of today, on the wheel or in the calendar', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 29, 12), toFake: ['Date'] })
    try {
      show()
      const drawer = open('Date Today')
      expect(drawer.getAllByRole('option').at(-1)).toHaveTextContent('Today')
      fireEvent.click(drawer.getByRole('button', { name: 'Open calendar' }))
      const day = drawer.getByRole('button', { name: '29 December 2026, today' })
      expect(day).toHaveFocus()
      expect(day).toBeEnabled()
      expect(drawer.getByRole('button', { name: '30 December 2026' })).toBeDisabled()
      expect(drawer.getByRole('button', { name: 'Next month' })).toBeDisabled()
      fireEvent.click(drawer.getByRole('button', { name: 'Previous month' }))
      expect(drawer.getByRole('button', { name: '30 November 2026' })).toBeEnabled()
      expect(drawer.getByRole('button', { name: 'Next month' })).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('passes on what was chosen when closed with Escape too', async () => {
    show()
    fireEvent.keyDown(open('Category No category').getByRole('listbox'), { key: 'ArrowDown' })
    fireEvent.keyDown(document, { key: 'Escape' })
    await gone()
    expect(change.onCategory).toHaveBeenCalledExactlyOnceWith('c1')
  })

  it("can't be opened while disabled", () => {
    show({ disabled: true })
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled()
  })
})
