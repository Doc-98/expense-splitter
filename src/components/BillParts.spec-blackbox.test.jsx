import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BillParts from './BillParts'
import { CurrencyProvider } from '../context/CurrencyProvider'

const MEMBERS = [
  { id: 'm-marta', name: 'Marta', active: true, avatarIcon: null },
  { id: 'm-luca', name: 'Luca', active: false, avatarIcon: null },
  { id: 'm-me', name: 'Alice', active: true, avatarIcon: null },
  { id: 'm-sofia', name: 'Sofia', active: true, avatarIcon: null },
  { id: 'm-extra', name: 'Omar', active: true, avatarIcon: null },
]

const shares = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))

const DINNER_ITEMS = [
  { id: 'i-oct', name: 'Octopus', total_price: 18, item_shares: shares('m-me', 'm-marta') },
  { id: 'i-bac', name: 'Bacalhau', total_price: 32, item_shares: shares('m-me', 'm-marta', 'm-luca', 'm-sofia') },
  { id: 'i-win', name: 'Wine', total_price: 15, item_shares: shares('m-marta', 'm-luca', 'm-sofia') },
  { id: 'i-lem', name: 'Lemonade', total_price: 3.5, item_shares: shares('m-me') },
  { id: 'i-des', name: 'Desserts', total_price: 12, item_shares: shares('m-luca', 'm-sofia') },
]

function renderParts(props) {
  return render(
    <CurrencyProvider>
      <BillParts {...props} />
    </CurrencyProvider>
  )
}

describe('BillParts (black-box)', () => {
  it('starts folded with aria-expanded="false" and inert panel, then toggles open and closed', async () => {
    const user = userEvent.setup({ delay: null })
    renderParts({
      bill: { id: 'b-1', paid_by: 'm-marta' },
      billPayers: [
        { member_id: 'm-marta', amount: 50 },
        { member_id: 'm-me', amount: 30.5 },
      ],
      items: DINNER_ITEMS,
      members: MEMBERS,
      myParticipantId: 'm-me',
    })

    const toggle = screen.getByRole('button', { name: "Everyone's part" })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    const panelId = toggle.getAttribute('aria-controls')
    expect(panelId).toBeTruthy()
    const panel = document.getElementById(panelId)
    expect(panel).toHaveAttribute('inert')

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(panel).not.toHaveAttribute('inert')

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(panel).toHaveAttribute('inert')
  })

  it('orders You first, includes departed members, omits uninvolved members, shows bars proportional to 47.5%, and renders totals', async () => {
    const user = userEvent.setup({ delay: null })
    renderParts({
      bill: { id: 'b-1', paid_by: 'm-marta' },
      billPayers: [
        { member_id: 'm-marta', amount: 50 },
        { member_id: 'm-me', amount: 30.5 },
      ],
      items: DINNER_ITEMS,
      members: MEMBERS,
      myParticipantId: 'm-me',
    })

    await user.click(screen.getByRole('button', { name: "Everyone's part" }))
    const panel = document.getElementById(
      screen.getByRole('button', { name: "Everyone's part" }).getAttribute('aria-controls')
    )

    expect(within(panel).queryByText('Omar')).toBeNull()
    expect(within(panel).queryByText(/Not assigned to anyone/i)).toBeNull()
    expect(within(panel).getByText('Total')).toBeInTheDocument()
    expect(within(panel).getByText('€80.50')).toBeInTheDocument()

    const youRow = within(panel).getByRole('button', { name: /\bYou\b/ })
    const martaRow = within(panel).getByRole('button', { name: /Marta/ })
    const lucaRow = within(panel).getByRole('button', { name: /Luca/ })
    const sofiaRow = within(panel).getByRole('button', { name: /Sofia/ })

    // You appears before Marta, Marta before Luca, Luca before Sofia
    expect(youRow.compareDocumentPosition(martaRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(martaRow.compareDocumentPosition(lucaRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(lucaRow.compareDocumentPosition(sofiaRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    expect(youRow).toHaveTextContent(/Share.*€20\.50/)
    expect(youRow).toHaveTextContent(/lent.*€10\.00/)
    expect(youRow).toHaveTextContent(/paid €30\.50/)
    expect(martaRow).toHaveTextContent(/Share.*€22\.00/)
    expect(martaRow).toHaveTextContent(/lent.*€28\.00/)
    expect(martaRow).toHaveTextContent(/paid €50\.00/)
    expect(lucaRow).toHaveTextContent(/Share.*€19\.00/)
    expect(lucaRow).toHaveTextContent(/borrowed.*€19\.00/)
    expect(lucaRow).toHaveTextContent(/paid nothing/)

    const martaBar = martaRow.closest('li').querySelector('.bill-part-bar')
    const youBar = youRow.closest('li').querySelector('.bill-part-bar')
    const lucaBar = lucaRow.closest('li').querySelector('.bill-part-bar')
    expect(martaBar).toHaveClass('is-lent')
    expect(parseFloat(martaBar.style.width)).toBeCloseTo(47.5, 1)
    expect(youBar).toHaveClass('is-lent')
    expect(parseFloat(youBar.style.width)).toBeCloseTo((10 / 28) * 47.5, 1)
    expect(lucaBar).toHaveClass('is-borrowed')
    expect(parseFloat(lucaBar.style.width)).toBeCloseTo((19 / 28) * 47.5, 1)
  })

  it('expands a person to show item breakdown labels and closes the previous person when opening another', async () => {
    const user = userEvent.setup({ delay: null })
    renderParts({
      bill: { id: 'b-1', paid_by: 'm-marta' },
      billPayers: [
        { member_id: 'm-marta', amount: 50 },
        { member_id: 'm-me', amount: 30.5 },
      ],
      items: [
        ...DINNER_ITEMS,
        {
          id: 'i-olives',
          name: 'Olives',
          total_price: 9,
          item_shares: [
            { member_id: 'm-me', shares: 2 },
            { member_id: 'm-luca', shares: 1 },
          ],
        },
      ],
      members: MEMBERS,
      myParticipantId: 'm-me',
    })

    await user.click(screen.getByRole('button', { name: "Everyone's part" }))
    const youRow = screen.getByRole('button', { name: /\bYou\b/ })
    const martaRow = screen.getByRole('button', { name: /Marta/ })

    await user.click(youRow)
    expect(youRow).toHaveAttribute('aria-expanded', 'true')
    const youScope = within(youRow.closest('li'))
    expect(youScope.getByText(/Octopus, split by 2/)).toBeInTheDocument()
    expect(youScope.getByText(/Bacalhau, split by 4/)).toBeInTheDocument()
    expect(youScope.getByText(/Lemonade/)).toBeInTheDocument()
    expect(youScope.queryByText(/Lemonade, split/)).toBeNull()
    expect(youScope.getByText(/Olives, split unevenly/)).toBeInTheDocument()

    await user.click(martaRow)
    expect(martaRow).toHaveAttribute('aria-expanded', 'true')
    expect(youRow).toHaveAttribute('aria-expanded', 'false')

    await user.click(martaRow)
    expect(martaRow).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows even with no bar, non-button row for payer with zero share, and unassigned row when items have nobody', async () => {
    const user = userEvent.setup({ delay: null })
    renderParts({
      bill: { id: 'b-7', paid_by: 'm-me' },
      billPayers: [
        { member_id: 'm-me', amount: 12 },
        { member_id: 'm-marta', amount: 10 },
      ],
      items: [
        { id: 'i-1', name: 'Soup', total_price: 10, item_shares: shares('m-marta') },
        { id: 'i-2', name: 'Desserts', total_price: 12, item_shares: [] },
      ],
      members: MEMBERS,
      myParticipantId: 'm-me',
    })

    await user.click(screen.getByRole('button', { name: "Everyone's part" }))
    const panel = document.getElementById(
      screen.getByRole('button', { name: "Everyone's part" }).getAttribute('aria-controls')
    )

    // You paid 12 with 0 items -> not a button
    expect(within(panel).queryByRole('button', { name: /\bYou\b/ })).toBeNull()
    expect(within(panel).getByText('You')).toBeInTheDocument()

    // Marta paid 10 and owes 10 -> even, no bar
    const martaItem = within(panel).getByText('Marta').closest('li')
    expect(martaItem).toHaveTextContent(/\beven\b/i)
    expect(martaItem.querySelector('.bill-part-bar')).toBeNull()

    expect(within(panel).getByText('Not assigned to anyone')).toBeInTheDocument()
    const unassignedRow = within(panel).getByText('Not assigned to anyone').closest('div, li')
    expect(unassignedRow).toHaveTextContent('€12.00')
    expect(within(panel).getByText('€22.00')).toBeInTheDocument()
  })
})
