import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import HomeBalance from './HomeBalance'

beforeEach(() => {
  localStorage.clear()
})

function plainAmounts(container) {
  return [...container.querySelectorAll('.visually-hidden')].map((el) => el.textContent.trim())
}

describe('HomeBalance (motion-and-polish brief)', () => {
  it('shows a single owed balance in words and plain amount', () => {
    const { container } = render(<HomeBalance totals={[{ code: 'EUR', owed: 2500, owe: 0, left: 0 }]} />)
    expect(container.textContent.toLowerCase()).toContain("you're owed")
    expect(plainAmounts(container)).toContain('€25.00')
  })

  it('shows a single negative balance as "you owe" without a sign', () => {
    const { container } = render(<HomeBalance totals={[{ code: 'EUR', owed: 0, owe: 1250, left: 0 }]} />)
    expect(container.textContent.toLowerCase()).toContain('you owe')
    expect(plainAmounts(container)).toContain('€12.50')
    expect(plainAmounts(container).join(' ')).not.toMatch(/[−+-]€/)
  })

  it('shows "all even" when owed and owe cancel out to zero', () => {
    const { container } = render(<HomeBalance totals={[{ code: 'EUR', owed: 0, owe: 0, left: 0 }]} />)
    expect(container.textContent.toLowerCase()).toContain('all even')
  })

  it('shows what is owed each way when balances go both ways in the same currency', () => {
    const { container } = render(<HomeBalance totals={[{ code: 'EUR', owed: 3000, owe: 1200, left: 0 }]} />)
    expect(container.textContent.toLowerCase()).toContain("you're owed")
    expect(plainAmounts(container)).toContain('€18.00')
    expect(container.textContent).toContain('€30.00')
    expect(container.textContent).toContain('€12.00')
  })

  it('shows a separate line per currency and never sums them together', () => {
    const { container } = render(
      <HomeBalance
        totals={[
          { code: 'EUR', owed: 1000, owe: 0, left: 0 },
          { code: 'USD', owed: 0, owe: 2000, left: 0 },
        ]}
      />
    )
    const amounts = plainAmounts(container)
    expect(amounts.some((a) => a.includes('€10.00'))).toBe(true)
    expect(amounts.some((a) => a.includes('$20.00'))).toBe(true)
  })

  it('notes when the total includes a group you have left', () => {
    const { container } = render(<HomeBalance totals={[{ code: 'EUR', owed: 1000, owe: 0, left: 1 }]} />)
    expect(container.textContent.toLowerCase()).toMatch(/left/)
    expect(screen.queryByText(/left/i)).toBeInTheDocument()
  })
})
