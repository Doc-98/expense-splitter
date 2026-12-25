import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import RollingAmount from './RollingAmount'

const originalMatchMedia = window.matchMedia

function mockReducedMotion(matches) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

beforeEach(() => {
  localStorage.clear()
  mockReducedMotion(false)
})

afterEach(() => {
  window.matchMedia = originalMatchMedia
})

describe('RollingAmount (motion-and-polish brief)', () => {
  it('exposes the plain amount in a .visually-hidden element and updates when text changes', () => {
    const { container, rerender } = render(<RollingAmount text="€12.50" name="balance-total" />)
    expect(container.querySelector('.visually-hidden')).toHaveTextContent('€12.50')

    rerender(<RollingAmount text="€25.00" name="balance-total" />)
    expect(container.querySelector('.visually-hidden')).toHaveTextContent('€25.00')
  })

  it('hides animated digit columns from screen readers', () => {
    const { container } = render(<RollingAmount text="€100.00" name="test-roll" />)
    const hidden = container.querySelector('[aria-hidden="true"]')
    expect(hidden).not.toBeNull()
  })

  it('shows the final amount immediately with reduced motion', () => {
    mockReducedMotion(true)
    const { container } = render(<RollingAmount text="€99.99" name="reduced-roll" />)
    expect(container.querySelector('.visually-hidden')).toHaveTextContent('€99.99')
  })
})
