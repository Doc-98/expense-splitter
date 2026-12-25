import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import GroupBalanceSummary from './GroupBalanceSummary'
import { CurrencyProvider } from '../context/CurrencyProvider'

const MEMBERS = [
  { id: 'me', name: 'Me' },
  { id: 'a', name: 'Alice' },
  { id: 'b', name: 'Bob' },
  { id: 'c', name: 'Carol' },
]

function renderSummary(settlement, netBalanceStyle) {
  return render(
    <MemoryRouter>
      <CurrencyProvider>
        <GroupBalanceSummary
          groupId="g1"
          settlement={settlement}
          members={MEMBERS}
          myParticipantId="me"
          highlightFullBalanceLine
          netBalanceStyle={netBalanceStyle}
        />
      </CurrencyProvider>
    </MemoryRouter>
  )
}

const netLine = () => document.querySelector('.balance-headline')

describe('GroupBalanceSummary net balance', () => {
  it('sums what you are owed from several people', () => {
    renderSummary([
      { from: 'a', to: 'me', amount: 10 },
      { from: 'b', to: 'me', amount: 4.5 },
    ])
    expect(netLine()).toHaveTextContent("You're owed in total")
    expect(netLine()).toHaveTextContent('14.50')
    expect(netLine()).toHaveClass('balance-positive')
  })

  it('subtracts what you owe from what you are owed', () => {
    renderSummary([
      { from: 'a', to: 'me', amount: 10 },
      { from: 'me', to: 'b', amount: 25 },
    ])
    expect(netLine()).toHaveTextContent('You owe in total')
    expect(netLine()).toHaveTextContent('15.00')
    expect(netLine()).toHaveClass('balance-negative')
  })

  it('says even when the lines cancel out', () => {
    renderSummary([
      { from: 'a', to: 'me', amount: 7 },
      { from: 'me', to: 'b', amount: 7 },
    ])
    expect(netLine()).toHaveTextContent("You're even overall")
  })

  it('ignores debts between other people', () => {
    renderSummary([
      { from: 'a', to: 'me', amount: 3 },
      { from: 'me', to: 'b', amount: 1 },
      { from: 'b', to: 'c', amount: 100 },
    ])
    expect(netLine()).toHaveTextContent('2.00')
  })

  it('makes a single debt the headline, said once', () => {
    renderSummary([{ from: 'a', to: 'me', amount: 19.9 }])
    expect(netLine()).toHaveTextContent(/Alice owes you/)
    expect(netLine()).toHaveTextContent('19.90')
    expect(screen.queryByText(/in total/)).not.toBeInTheDocument()
    expect(document.querySelectorAll('.balance-line')).toHaveLength(0)
  })

  it('leaves a single debt a plain line in the other layouts', () => {
    renderSummary([{ from: 'me', to: 'a', amount: 19.9 }], 'total')
    expect(document.querySelector('.balance-line')).toHaveTextContent('You owe Alice €19.90')
    expect(document.querySelector('.balance-net-total')).toBeNull()
  })

  it('shows no net line when you are settled up', () => {
    renderSummary([{ from: 'b', to: 'c', amount: 100 }])
    expect(netLine()).toBeNull()
    expect(screen.getByText(/all settled up/)).toBeInTheDocument()
  })

  it('puts the net balance above the debts by default', () => {
    renderSummary([
      { from: 'a', to: 'me', amount: 10 },
      { from: 'b', to: 'me', amount: 4.5 },
    ])
    expect(netLine()).toBe(document.querySelector('.balance-summary').firstElementChild)
  })

  it('can show the total under a line after the debts, or as a small footnote, or not at all', () => {
    const lines = [
      { from: 'a', to: 'me', amount: 10 },
      { from: 'me', to: 'b', amount: 25 },
    ]
    const { unmount } = renderSummary(lines, 'total')
    const total = document.querySelector('.balance-net-total')
    expect(total).toHaveTextContent(/Net\s*you owe €15\.00/)
    expect(total).toBe(document.querySelector('.balance-summary').lastElementChild)
    unmount()

    const second = renderSummary(lines, 'note')
    expect(document.querySelector('.balance-net-note')).toHaveTextContent("Overall you owe €15.00")
    expect(document.querySelector('.balance-net-note .mono')).toHaveClass('balance-negative')
    second.unmount()

    renderSummary(lines, 'off')
    expect(screen.queryByText(/Net|Overall|in total/)).not.toBeInTheDocument()
  })
})

describe('GroupBalanceSummary after a bill was added', () => {
  const view = (amount, props) => (
    <MemoryRouter>
      <CurrencyProvider>
        <GroupBalanceSummary groupId="g1" settlement={[{ from: 'a', to: 'me', amount }]} members={MEMBERS} myParticipantId="me" {...props} />
      </CurrencyProvider>
    </MemoryRouter>
  )

  it('says how far the balance moved, once nothing covers it', () => {
    const { rerender } = render(view(10))
    rerender(view(28.47, { justAdded: true, hold: true }))
    expect(screen.queryByText(/more/)).not.toBeInTheDocument()
    rerender(view(28.47, { justAdded: true }))
    expect(screen.getByText('€18.47 more')).toBeInTheDocument()
    rerender(view(28.47))
    expect(screen.queryByText(/more/)).not.toBeInTheDocument()
  })

  it('says less when the bill was somebody else\'s', () => {
    const { rerender } = render(view(10))
    rerender(view(4, { justAdded: true }))
    expect(screen.getByText('€6.00 less')).toBeInTheDocument()
  })
})
