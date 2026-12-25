import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { InkProvider } from './InkProvider'
import { useInk } from './InkContext'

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

function Trigger({ onCovered, title = 'Dinner', amount = '€42.00', caption = 'Saved' }) {
  const { covering, spill } = useInk()
  return (
    <div>
      <span data-testid="covering">{String(Boolean(covering))}</span>
      <button
        type="button"
        onClick={() => spill({ from: { x: 100, y: 200 }, title, amount, caption, onCovered })}
      >
        Save bill
      </button>
    </div>
  )
}

const originalMatchMedia = window.matchMedia

beforeEach(() => {
  mockReducedMotion(false)
})

afterEach(() => {
  window.matchMedia = originalMatchMedia
  vi.useRealTimers()
})

describe('InkProvider and useInk (motion-and-polish brief)', () => {
  it('without a provider, shows no ink and calls onCovered immediately once', async () => {
    const onCovered = vi.fn()
    const user = userEvent.setup()
    render(<Trigger onCovered={onCovered} />)

    await user.click(screen.getByRole('button', { name: 'Save bill' }))
    expect(onCovered).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /tap to skip/i })).not.toBeInTheDocument()
  })

  it('with reduced motion, shows no ink and calls onCovered immediately once', async () => {
    mockReducedMotion(true)
    const onCovered = vi.fn()
    const user = userEvent.setup()
    render(
      <InkProvider>
        <Trigger onCovered={onCovered} />
      </InkProvider>
    )

    await user.click(screen.getByRole('button', { name: 'Save bill' }))
    expect(onCovered).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /tap to skip/i })).not.toBeInTheDocument()
  })

  it('shows the ink button with "Tap to skip" and calls onCovered exactly once when skipped', async () => {
    const onCovered = vi.fn()
    const user = userEvent.setup()
    render(
      <InkProvider>
        <Trigger onCovered={onCovered} title="Groceries" amount="€25.00" caption="Saved" />
      </InkProvider>
    )

    await user.click(screen.getByRole('button', { name: 'Save bill' }))
    const skipBtn = await screen.findByRole('button', { name: /tap to skip/i })
    expect(skipBtn).toBeInTheDocument()
    expect(skipBtn).toHaveTextContent('Groceries')
    expect(skipBtn).toHaveTextContent('€25.00')
    expect(skipBtn).toHaveTextContent('Saved')

    await user.click(skipBtn)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20))
    })
    expect(onCovered).toHaveBeenCalledTimes(1)
  })
})
