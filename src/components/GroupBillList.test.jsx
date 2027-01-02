import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupBillList from './GroupBillList'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupItemsByDate } from '../lib/dateGroups'
import { useListKeyboardNav } from '../lib/useListKeyboardNav'

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: vi.fn(),
  },
}))

const GROUP = {
  id: 'group-1',
  name: 'Road Trip',
  admin_id: 'member-alice',
  is_personal: false,
}

function makeBill(index, dayOffset = 0, overrides = {}) {
  const baseUtc = Date.UTC(2026, 8, 28, 23, 59, 0)
  const timestamp = new Date(baseUtc - dayOffset * 86_400_000 - (index % 10) * 60_000).toISOString()
  return {
    id: `bill-${index}`,
    group_id: 'group-1',
    title: `Bill #${index}`,
    note: null,
    created_at: timestamp,
    created_by: 'user-me',
    paid_by: 'member-alice',
    items: [
      {
        id: `item-${index}`,
        total_price: 10 + index,
        category_id: null,
        item_shares: [
          { member_id: 'member-alice', shares: 1 },
          { member_id: 'member-bob', shares: 1 },
        ],
      },
    ],
    bill_payers: [],
    ...overrides,
  }
}

const Where = () => <output data-testid="where">{useLocation().pathname}</output>

function BillListHarness({
  bills,
  activeBillId = null,
  selectMode = false,
  selectedIds = new Set(),
  onOpen = vi.fn(),
  onToggleSelected = vi.fn(),
  onEnterSelectMode = vi.fn(),
  onShare = vi.fn(),
  onDelete = vi.fn(),
  setError = vi.fn(),
  refreshBills = vi.fn(),
}) {
  const billGroups = groupItemsByDate(bills)
  const billNav = useListKeyboardNav({
    page: 0,
    setPage: vi.fn(),
    maxPage: 0,
    itemCount: bills.length,
    disabled: selectMode,
    onOpen: (idx) => onOpen(idx, bills[idx]),
  })

  return (
    <MemoryRouter>
      <Where />
      <CurrencyProvider>
        <GroupBillList
          groupId="group-1"
          group={GROUP}
          billGroups={billGroups}
          visibleBills={bills}
          billNav={billNav}
          activeBillId={activeBillId}
          billPersonalTotals={new Map()}
          myParticipantId="member-alice"
          showLentBorrowedStatus={false}
          selectMode={selectMode}
          selectedIds={selectedIds}
          onToggleSelected={onToggleSelected}
          onEnterSelectMode={onEnterSelectMode}
          onShare={onShare}
          onDelete={onDelete}
          setError={setError}
          refreshBills={refreshBills}
        />
      </CurrencyProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  vi.restoreAllMocks()
})

function renderedTitles() {
  return Array.from(document.querySelectorAll('.card-list-item-title')).map((el) => el.textContent)
}

describe('GroupBillList — empty, single, many, and large lists', () => {
  it('renders cleanly with an empty list', () => {
    render(<BillListHarness bills={[]} />)
    expect(renderedTitles()).toEqual([])
  })

  it('renders a single bill with its link and action trigger', () => {
    const bill = makeBill(0, 0, { title: 'Espresso' })
    render(<BillListHarness bills={[bill]} />)

    expect(renderedTitles()).toEqual(['Espresso'])
    expect(screen.getByRole('link', { name: /Espresso/ })).toHaveAttribute('href', '/groups/group-1/bills/bill-0')
    expect(screen.getByRole('button', { name: 'Actions for Espresso' })).toBeInTheDocument()
  })

  it('says where picking is on a bill, and leads there', () => {
    const picking = { phase: 'picking', people: 6, done: 2, waiting: 4, left: 3, me: 'none' }
    render(
      <BillListHarness
        bills={[
          makeBill(0, 0, { title: 'Market', note: 'A note', picking }),
          makeBill(1, 0, { title: 'Dinner', picking: { ...picking, phase: 'checking', done: 6, waiting: 0, me: 'done' } }),
        ]}
      />
    )
    const market = screen.getByRole('link', { name: /Market/ })
    expect(market).toHaveTextContent('2 of 6 have picked')
    expect(market).toHaveTextContent('Pick yours')
    expect(market).toHaveAttribute('href', '/groups/group-1/bills/bill-0/pick')
    const dinner = screen.getByRole('link', { name: /Dinner/ })
    expect(dinner).toHaveTextContent('3 to check')
    expect(dinner).toHaveAttribute('href', '/groups/group-1/bills/bill-1')
  })

  it('renders bills across multiple date groups in exact order without drops or duplicates', () => {
    const bills = [
      makeBill(0, 0, { title: 'Dinner' }),
      makeBill(1, 0, { title: 'Lunch' }),
      makeBill(2, 1, { title: 'Groceries' }),
      makeBill(3, 2, { title: 'Taxi' }),
      makeBill(4, 2, { title: 'Museum' }),
    ]
    render(<BillListHarness bills={bills} />)

    expect(renderedTitles()).toEqual(['Dinner', 'Lunch', 'Groceries', 'Taxi', 'Museum'])
  })

  it('handles a large list (200 bills across date groups) with accurate index mapping on keyboard navigation', async () => {
    const bills = Array.from({ length: 200 }, (_, i) => makeBill(i, Math.floor(i / 10)))
    const onOpen = vi.fn()
    const user = userEvent.setup()

    render(<BillListHarness bills={bills} onOpen={onOpen} />)
    expect(renderedTitles()).toHaveLength(200)
    expect(renderedTitles()[0]).toBe('Bill #0')
    expect(renderedTitles()[100]).toBe('Bill #100')
    expect(renderedTitles()[199]).toBe('Bill #199')

    // Move across the first date-group boundary (group 0 has 10 bills, index 0..9; index 10 is in group 1).
    for (let step = 0; step < 11; step++) {
      await user.keyboard('{ArrowDown}')
    }
    await user.keyboard('{Enter}')

    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledWith(10, bills[10])
  })
})

describe('GroupBillList — active bill, selection, actions & list updates', () => {
  it('marks the active bill and updates when activeBillId changes', () => {
    const bills = [
      makeBill(0, 0, { title: 'First' }),
      makeBill(1, 1, { title: 'Second' }),
      makeBill(2, 2, { title: 'Third' }),
    ]

    const { rerender } = render(<BillListHarness bills={bills} activeBillId="bill-1" />)
    const linksBefore = screen.getAllByRole('link')
    const secondRowBefore = linksBefore[1].closest('li') || linksBefore[1]
    const firstRowBefore = linksBefore[0].closest('li') || linksBefore[0]
    expect(secondRowBefore.outerHTML).not.toEqual(firstRowBefore.outerHTML)
    expect(
      linksBefore[1].getAttribute('aria-current') === 'page' ||
        secondRowBefore.className.includes('active') ||
        linksBefore[1].className.includes('active')
    ).toBe(true)

    rerender(<BillListHarness bills={bills} activeBillId="bill-2" />)
    const linksAfter = screen.getAllByRole('link')
    const thirdRowAfter = linksAfter[2].closest('li') || linksAfter[2]
    const secondRowAfter = linksAfter[1].closest('li') || linksAfter[1]
    expect(
      linksAfter[2].getAttribute('aria-current') === 'page' ||
        thirdRowAfter.className.includes('active') ||
        linksAfter[2].className.includes('active')
    ).toBe(true)
    expect(
      linksAfter[1].getAttribute('aria-current') === 'page' ||
        secondRowAfter.className.includes('active') ||
        linksAfter[1].className.includes('active')
    ).toBe(false)
  })

  it('toggles the exact bill ID in select mode', async () => {
    const bills = [
      makeBill(0, 0, { title: 'Alpha' }),
      makeBill(1, 1, { title: 'Beta' }),
      makeBill(2, 2, { title: 'Gamma' }),
    ]
    const onToggleSelected = vi.fn()
    const user = userEvent.setup()

    render(
      <BillListHarness
        bills={bills}
        selectMode
        selectedIds={new Set(['bill-0'])}
        onToggleSelected={onToggleSelected}
      />
    )

    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(3)
    expect(checkboxes[0]).toBeChecked()
    expect(checkboxes[1]).not.toBeChecked()

    await user.click(checkboxes[1])
    expect(onToggleSelected).toHaveBeenCalledWith('bill-1')
  })

  it('routes per-bill menu actions (Delete, Select) to the exact bill', async () => {
    const bills = [
      makeBill(0, 0, { title: 'Dinner' }),
      makeBill(1, 1, { title: 'Groceries' }),
    ]
    const onDelete = vi.fn()
    const onEnterSelectMode = vi.fn()
    const user = userEvent.setup()

    render(
      <BillListHarness
        bills={bills}
        onDelete={onDelete}
        onEnterSelectMode={onEnterSelectMode}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Actions for Groceries' }))
    await user.click(within(document.querySelector('.bill-menu-popover')).getByRole('button', { name: 'Delete' }))
    expect(onDelete).toHaveBeenCalledWith(bills[1])

    await user.click(screen.getByRole('button', { name: 'Actions for Dinner' }))
    await user.click(screen.getByRole('button', { name: 'Select' }))
    expect(onEnterSelectMode).toHaveBeenCalledWith('bill-0')
  })

  it('hides the lent/borrowed status line when net balance on a bill is €0.00', () => {
    const bill = makeBill(0, 0, {
      title: 'Own coffee',
      items: [{ id: 'i0', total_price: 5, category_id: null, item_shares: [{ member_id: 'member-alice', shares: 1 }] }],
    })
    const totals = { [bill.id]: { 'member-alice': { paid: 5, consumed: 5 } } }
    render(
      <MemoryRouter>
        <CurrencyProvider>
          <GroupBillList
            groupId="group-1"
            group={GROUP}
            billGroups={groupItemsByDate([bill])}
            visibleBills={[bill]}
            billNav={{ active: false, focusedIndex: -1, rowRef: null }}
            activeBillId={null}
            billPersonalTotals={totals}
            myParticipantId="member-alice"
            showLentBorrowedStatus
            selectMode={false}
            selectedIds={new Set()}
            onToggleSelected={vi.fn()}
            onEnterSelectMode={vi.fn()}
            onShare={vi.fn()}
            onDelete={vi.fn()}
            setError={vi.fn()}
            refreshBills={vi.fn()}
          />
        </CurrencyProvider>
      </MemoryRouter>
    )
    expect(screen.getByText('Own coffee')).toBeInTheDocument()
    expect(screen.queryByText(/You lent/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/You borrowed/i)).not.toBeInTheDocument()
  })

  it('recomputes bill indices accurately when bills are prepended or removed', async () => {
    const initial = [
      makeBill(1, 1, { title: 'Old First' }),
      makeBill(2, 2, { title: 'Old Second' }),
    ]
    const onOpen = vi.fn()
    const user = userEvent.setup()

    const { rerender } = render(<BillListHarness bills={initial} onOpen={onOpen} />)

    const updated = [
      makeBill(0, 0, { title: 'New First' }),
      makeBill(2, 2, { title: 'Old Second' }),
    ]
    rerender(<BillListHarness bills={updated} onOpen={onOpen} />)

    expect(renderedTitles()).toEqual(['New First', 'Old Second'])

    await user.keyboard('{ArrowDown}')
    await user.keyboard('{Enter}')
    expect(onOpen).toHaveBeenCalledWith(0, updated[0])
  })
})

describe("GroupBillList — bills you're not in", () => {
  // Bill #0: €10.00, between Alice and Bob; you are Carl.
  const OTHERS = { 'member-alice': { paid: 10, consumed: 5 }, 'member-bob': { paid: 0, consumed: 5 } }

  function renderRow({ bill = makeBill(0), totals = { 'bill-0': OTHERS }, ...props } = {}) {
    const bills = [bill]
    render(
      <MemoryRouter>
        <CurrencyProvider>
          <GroupBillList
            groupId="group-1"
            group={GROUP}
            billGroups={groupItemsByDate(bills)}
            visibleBills={bills}
            billNav={{ active: false, focusedIndex: -1, rowRef: null }}
            billPersonalTotals={totals}
            myParticipantId="member-carl"
            showLentBorrowedStatus
            selectedIds={new Set()}
            {...props}
          />
        </CurrencyProvider>
      </MemoryRouter>
    )
    return document.querySelector('.bill-amount-block')
  }

  it('show a grey dash instead of the amount by default', () => {
    const block = renderRow()
    expect(block).toHaveTextContent('–You are not involved')
    expect(block).not.toHaveTextContent('€10.00')
    expect(block.querySelector('.bill-amount-total')).toHaveClass('is-uninvolved')
  })

  it('show the amount in grey when that is the choice', () => {
    const block = renderRow({ uninvolvedBillDisplay: 'amount' })
    expect(block).toHaveTextContent('€10.00You are not involved')
    expect(block.querySelector('.bill-amount-total')).toHaveClass('is-uninvolved')
  })

  it('show the dash even while their items are still unassigned', () => {
    const bill = makeBill(0, 0, { items: [{ id: 'i0', total_price: 50, category_id: null, item_shares: [] }] })
    const block = renderRow({ bill, totals: { 'bill-0': { 'member-bob': { paid: 50, consumed: 0 } } } })
    expect(block).toHaveTextContent('–You are not involved')
  })

  it('keep the dash with the lent/borrowed line off, still explained to screen readers', () => {
    const block = renderRow({ showLentBorrowedStatus: false })
    expect(block).toHaveTextContent('–')
    expect(block.querySelector('.bill-amount-status')).toBeNull()
    expect(screen.getByText('You are not involved')).toHaveClass('visually-hidden')
  })

  it.each([
    ['the totals are still loading', { totals: {} }],
    ["it isn't known yet who you are here", { myParticipantId: undefined }],
    ['this is the Personal space', { group: { ...GROUP, is_personal: true } }],
    ['you paid for a bill that comes to nothing yet', { totals: { 'bill-0': { 'member-carl': { paid: 0, consumed: 0 } } } }],
    ['you are in the bill', { myParticipantId: 'member-bob' }],
  ])('keep the normal amount when %s', (_, props) => {
    const block = renderRow(props)
    expect(block).toHaveTextContent('€10.00')
    expect(block).not.toHaveTextContent('You are not involved')
    expect(block.querySelector('.bill-amount-total')).not.toHaveClass('is-uninvolved')
  })
})

describe('GroupBillList — opening a bill', () => {
  afterEach(() => {
    delete document.startViewTransition
    delete window.matchMedia
  })
  const at = () => screen.getByTestId('where').textContent
  function openWith({ wide = false, ...click } = {}) {
    document.startViewTransition = vi.fn((update) => {
      update()
      return { ready: Promise.resolve(), finished: Promise.resolve() }
    })
    window.matchMedia = (query) => ({ matches: wide && query.includes('1024px') })
    document.documentElement.animate = () => ({ cancel() {} })
    render(<BillListHarness bills={[makeBill(0, 0, { title: 'Espresso' })]} />)
    fireEvent.click(screen.getByRole('link', { name: /Espresso/ }), { detail: 1, ...click })
  }

  it('grows the row into the page on a tap', () => {
    openWith()
    expect(document.startViewTransition).toHaveBeenCalledOnce()
    expect(at()).toBe('/groups/group-1/bills/bill-0')
  })

  it('just opens it from the keyboard', () => {
    openWith({ detail: 0 })
    expect(document.startViewTransition).not.toHaveBeenCalled()
    expect(at()).toBe('/groups/group-1/bills/bill-0')
  })

  it('grows beside the list on a wide screen too, once', () => {
    openWith({ wide: true })
    expect(document.startViewTransition).toHaveBeenCalledOnce()
    expect(at()).toBe('/groups/group-1/bills/bill-0')
  })
})
