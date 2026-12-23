import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BillParts from './BillParts'
import { CurrencyProvider } from '../context/CurrencyProvider'

const MEMBERS = [
  { id: 'marta', name: 'Marta', active: true },
  { id: 'you', name: 'Vince', active: true },
  { id: 'luca', name: 'Luca', active: false },
]
const even = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))
const ITEMS = [
  { id: 'i1', name: 'Pizza', total_price: '20.00', item_shares: even('you', 'marta') },
  { id: 'i2', name: 'Wine', total_price: '12.00', item_shares: even('luca') },
]

beforeEach(() => localStorage.clear())

function setup(props = {}) {
  const user = userEvent.setup({ delay: null })
  render(
    <CurrencyProvider>
      <BillParts
        bill={{ id: 'b', paid_by: 'marta' }}
        billPayers={[]}
        items={ITEMS}
        members={MEMBERS}
        myParticipantId="you"
        {...props}
      />
    </CurrencyProvider>
  )
  const head = screen.getByRole('button', { name: "Everyone's part" })
  return { user, head, panel: document.getElementById(head.getAttribute('aria-controls')) }
}

describe('BillParts', () => {
  it('starts folded with its contents out of reach, and opens on a tap', async () => {
    const { user, head, panel } = setup()
    expect(head).toHaveAttribute('aria-expanded', 'false')
    expect(panel).toHaveAttribute('inert')
    await user.click(head)
    expect(head).toHaveAttribute('aria-expanded', 'true')
    expect(panel).not.toHaveAttribute('inert')
  })

  it("shows everyone's share, what they paid, and what they lent or borrowed", async () => {
    const { user, head } = setup()
    await user.click(head)
    expect(screen.getByRole('button', { name: /^You Share €10.00 borrowed €10.00 paid nothing$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Marta Share €10.00 lent €22.00 paid €32.00$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Luca Share €12.00 borrowed €12.00 paid nothing$/ })).toBeInTheDocument()
  })

  it('tips right for lent and left for borrowed, in proportion', () => {
    setup()
    const bars = [...document.querySelectorAll('.bill-part-bar')]
    expect(bars.map((b) => b.classList.contains('is-lent'))).toEqual([false, true, false])
    expect(bars[1].style.width).toBe('47.5%')
    expect(parseFloat(bars[0].style.width)).toBeCloseTo((10 / 22) * 47.5)
  })

  it("lists one person's items at a time, and closes on a second tap", async () => {
    const { user, head } = setup()
    await user.click(head)
    const you = screen.getByRole('button', { name: /^You/ })
    const luca = screen.getByRole('button', { name: /^Luca/ })
    const itemsOf = (button) => document.getElementById(button.getAttribute('aria-controls'))
    expect(itemsOf(you)).not.toBeVisible()

    await user.click(you)
    expect(within(itemsOf(you)).getByText('Pizza, split by 2')).toBeVisible()
    await user.click(luca)
    expect(itemsOf(you)).not.toBeVisible()
    expect(within(itemsOf(luca)).getByText('Wine')).toBeVisible()
    await user.click(luca)
    expect(itemsOf(luca)).not.toBeVisible()
  })

  it('says what nobody is assigned to', () => {
    setup({ items: [ITEMS[0], { ...ITEMS[1], item_shares: [] }] })
    expect(screen.getByText('Not assigned to anyone').parentElement).toHaveTextContent('€12.00')
  })

  it('calls someone who paid exactly their share even, with no bar', () => {
    setup({ billPayers: [{ member_id: 'you', amount: 10 }, { member_id: 'marta', amount: 22 }] })
    const you = document.querySelector('.bill-part-row')
    expect(you).toHaveTextContent('even')
    expect(you.querySelector('.bill-part-bar')).toBeNull()
  })

  it("isn't a button for someone who only paid", () => {
    setup({ items: [{ ...ITEMS[0], item_shares: even('you') }, ITEMS[1]] })
    expect(document.querySelectorAll('div.bill-part-row')).toHaveLength(1)
    expect(document.querySelector('div.bill-part-row')).toHaveTextContent('Marta')
  })
})
