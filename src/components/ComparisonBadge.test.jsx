import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import ComparisonBadge from './ComparisonBadge'

describe('ComparisonBadge', () => {
  it('renders nothing when both periods are zero', () => {
    const { container } = render(<ComparisonBadge comparison={{ changePercent: null, current: 0, previous: 0 }} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing after a period with more refunded than spent, which was not "nothing"', () => {
    const { container } = render(<ComparisonBadge comparison={{ changePercent: null, current: 20, previous: -50 }} />)
    expect(container).toBeEmptyDOMElement()
  })

  // On screen it's short; a screen reader also hears what it's compared with.
  const badgeOf = (comparison) => render(<ComparisonBadge comparison={comparison} before="November" />).container.firstChild
  const onScreen = (badge) => {
    const copy = badge.cloneNode(true)
    copy.querySelectorAll('.visually-hidden').forEach((e) => e.remove())
    return copy.textContent
  }

  it('says "new" when there is nothing to compare against', () => {
    const badge = badgeOf({ changePercent: null, current: 50, previous: 0 })
    expect(onScreen(badge)).toBe('new')
    expect(badge).toHaveTextContent('new, nothing in November')
  })

  it('says "same" when the change is exactly zero', () => {
    const badge = badgeOf({ changePercent: 0, current: 50, previous: 50 })
    expect(onScreen(badge)).toBe('same')
    expect(badge).toHaveTextContent('same as November')
  })

  it('shows an increase in red with an up arrow', () => {
    const badge = badgeOf({ changePercent: 25, current: 125, previous: 100 })
    expect(onScreen(badge)).toBe('▲ 25%')
    expect(badge).toHaveTextContent('25% more than November')
    expect(badge).toHaveClass('balance-negative')
  })

  it('shows a decrease in green with a down arrow, never a minus sign', () => {
    const badge = badgeOf({ changePercent: -25, current: 75, previous: 100 })
    expect(onScreen(badge)).toBe('▼ 25%')
    expect(badge).toHaveTextContent('25% less than November')
    expect(badge).toHaveClass('balance-positive')
  })
})
