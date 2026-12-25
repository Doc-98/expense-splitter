import { beforeEach, describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { CurrencyProvider } from '../context/CurrencyProvider'
import SettleSeesaw from './SettleSeesaw'

beforeEach(() => {
  localStorage.clear()
})

const MEMBERS = [
  { id: 'm1', name: 'Alice' },
  { id: 'm2', name: 'Bob' },
]

function renderSeesaw(debts) {
  return render(
    <CurrencyProvider>
      <SettleSeesaw debts={debts} members={MEMBERS} />
    </CurrencyProvider>
  )
}

describe('SettleSeesaw (motion-and-polish brief)', () => {
  it('shows what is left to settle when debts exist', () => {
    const { container } = renderSeesaw([{ from: 'm2', to: 'm1', amount: 15 }])
    expect(container.textContent).toContain('€15.00')
    expect(container.textContent).not.toBe('')
  })

  it('updates cleanly when debts drop to empty (even)', () => {
    const { container, rerender } = renderSeesaw([{ from: 'm2', to: 'm1', amount: 15 }])
    expect(container.textContent).toContain('€15.00')

    rerender(
      <CurrencyProvider>
        <SettleSeesaw debts={[]} members={MEMBERS} />
      </CurrencyProvider>
    )
    expect(container.textContent).not.toContain('€15.00')
  })
})
