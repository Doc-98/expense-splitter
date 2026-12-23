import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import GroupBillList from './GroupBillList'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupItemsByDate } from '../lib/dateGroups'
import { useListKeyboardNav } from '../lib/useListKeyboardNav'

vi.mock('../supabaseClient', () => ({ supabase: { from: vi.fn() } }))

const SHARED_GROUP = { id: 'group-1', name: 'Road Trip', admin_id: 'member-alice', is_personal: false }
const PERSONAL_GROUP = { id: 'personal-1', name: 'Personal', admin_id: 'member-alice', is_personal: true }

function makeBill(overrides = {}) {
  return {
    id: 'bill-1',
    group_id: 'group-1',
    title: 'Hotel',
    note: null,
    created_at: new Date(Date.UTC(2026, 8, 28, 18, 0, 0)).toISOString(),
    created_by: 'user-bob',
    paid_by: 'member-bob',
    items: [
      {
        id: 'item-1',
        total_price: 80,
        category_id: null,
        item_shares: [
          { member_id: 'member-bob', shares: 1 },
          { member_id: 'member-carol', shares: 1 },
        ],
      },
    ],
    bill_payers: [],
    ...overrides,
  }
}

function Harness({
  bill,
  group = SHARED_GROUP,
  billPersonalTotals,
  myParticipantId = 'member-alice',
  showLentBorrowedStatus = true,
  uninvolvedBillDisplay,
}) {
  const bills = [bill]
  const billGroups = groupItemsByDate(bills)
  const billNav = useListKeyboardNav({
    page: 0,
    setPage: vi.fn(),
    maxPage: 0,
    itemCount: bills.length,
    disabled: false,
    onOpen: vi.fn(),
  })

  return (
    <MemoryRouter>
      <CurrencyProvider>
        <GroupBillList
          groupId={group.id}
          group={group}
          billGroups={billGroups}
          visibleBills={bills}
          billNav={billNav}
          activeBillId={null}
          billPersonalTotals={billPersonalTotals}
          myParticipantId={myParticipantId}
          showLentBorrowedStatus={showLentBorrowedStatus}
          uninvolvedBillDisplay={uninvolvedBillDisplay}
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
}

describe('GroupBillList uninvolved bills (black-box)', () => {
  it.each([
    ['dash (default omitted)', undefined, true, '–', false],
    ['dash explicit', 'dash', true, '–', false],
    ['dash with line off', 'dash', false, '–', true],
    ['grey amount with line on', 'amount', true, '€80.00', false],
    ['grey amount with line off', 'amount', false, '€80.00', true],
  ])('renders %s correctly when you are not in the bill', (_name, display, showLine, expectedAmount, hiddenText) => {
    const { container } = render(
      <Harness
        bill={makeBill()}
        billPersonalTotals={{ 'bill-1': { 'member-bob': { paid: 80, consumed: 40 } } }}
        showLentBorrowedStatus={showLine}
        uninvolvedBillDisplay={display}
      />
    )

    const amount = container.querySelector('.bill-amount-total')
    expect(amount).toHaveClass('is-uninvolved')
    expect(amount).toHaveTextContent(expectedAmount)

    const label = screen.getByText('You are not involved')
    if (hiddenText) expect(label).toHaveClass('visually-hidden')
    else expect(label).not.toHaveClass('visually-hidden')
  })

  it('also treats explicit { paid: 0, consumed: 0 } as not involved', () => {
    const { container } = render(
      <Harness
        bill={makeBill()}
        billPersonalTotals={{ 'bill-1': { 'member-alice': { paid: 0, consumed: 0 } } }}
        showLentBorrowedStatus={true}
        uninvolvedBillDisplay="dash"
      />
    )

    expect(container.querySelector('.bill-amount-total')).toHaveClass('is-uninvolved')
    expect(container.querySelector('.bill-amount-total')).toHaveTextContent('–')
  })

  it('still shows the dash when items are unassigned and you neither paid nor share', () => {
    const { container } = render(
      <Harness
        bill={makeBill({
          items: [{ id: 'i-u', total_price: 50, category_id: null, item_shares: [] }],
        })}
        billPersonalTotals={{ 'bill-1': { 'member-bob': { paid: 50, consumed: 0 } } }}
        showLentBorrowedStatus={true}
        uninvolvedBillDisplay="dash"
      />
    )

    expect(container.querySelector('.bill-amount-total')).toHaveClass('is-uninvolved')
    expect(container.querySelector('.bill-amount-total')).toHaveTextContent('–')
  })

  it.each([
    ['paid only', SHARED_GROUP, { 'bill-1': { 'member-alice': { paid: 80, consumed: 0 } } }, 'member-alice'],
    ['share only', SHARED_GROUP, { 'bill-1': { 'member-alice': { paid: 0, consumed: 40 } } }, 'member-alice'],
    ['Personal group', PERSONAL_GROUP, { 'bill-1': {} }, 'member-alice'],
    ['missing bill entry (loading)', SHARED_GROUP, {}, 'member-alice'],
    ['missing myParticipantId', SHARED_GROUP, { 'bill-1': { 'member-bob': { paid: 80, consumed: 40 } } }, undefined],
  ])('shows normal total when: %s', (_case, group, totals, myId) => {
    const { container } = render(
      <Harness
        bill={makeBill({ group_id: group.id })}
        group={group}
        billPersonalTotals={totals}
        myParticipantId={myId}
        showLentBorrowedStatus={true}
        uninvolvedBillDisplay="dash"
      />
    )

    const amount = container.querySelector('.bill-amount-total')
    expect(amount).not.toHaveClass('is-uninvolved')
    expect(amount).toHaveTextContent('€80.00')
    expect(screen.queryByText('You are not involved')).toBeNull()
  })
})
