import { useState } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CurrencyProvider } from './CurrencyProvider'
import { useCurrency } from './CurrencyContext'

beforeEach(() => localStorage.clear())

describe('CurrencyProvider / useCurrency memoization', () => {
  it('keeps context value, format, and setters referentially stable across unrelated parent re-renders', async () => {
    const snapshots = []

    function Consumer() {
      const ctx = useCurrency()
      snapshots.push(ctx)
      return <span data-testid="formatted">{ctx.format(12.5)}</span>
    }

    function Harness() {
      const [tick, setTick] = useState(0)
      return (
        <div>
          <button type="button" onClick={() => setTick((t) => t + 1)}>
            Rerender {tick}
          </button>
          <CurrencyProvider>
            <Consumer />
          </CurrencyProvider>
        </div>
      )
    }

    const user = userEvent.setup()
    render(<Harness />)
    expect(snapshots).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: /Rerender/ }))
    await user.click(screen.getByRole('button', { name: /Rerender/ }))

    expect(snapshots.length).toBeGreaterThanOrEqual(3)
    expect(snapshots[1]).toBe(snapshots[0])
    expect(snapshots[2]).toBe(snapshots[0])
    expect(snapshots[1].format).toBe(snapshots[0].format)

    for (const [key, fn] of Object.entries(snapshots[0])) {
      if (typeof fn === 'function') {
        expect(snapshots[1][key]).toBe(fn)
        expect(snapshots[2][key]).toBe(fn)
      }
    }
  })

  it('updates format when the currency changes and stays memoized on subsequent parent re-renders', async () => {
    const snapshots = []

    function Consumer() {
      const ctx = useCurrency()
      snapshots.push(ctx)
      const setter = Object.entries(ctx).find(([k, v]) => k !== 'format' && typeof v === 'function')?.[1]
      return (
        <div>
          <span data-testid="formatted">{ctx.format(10)}</span>
          <button type="button" onClick={() => setter?.('USD')}>
            Switch USD
          </button>
        </div>
      )
    }

    function Harness() {
      const [tick, setTick] = useState(0)
      return (
        <div>
          <button type="button" onClick={() => setTick((t) => t + 1)}>
            Rerender {tick}
          </button>
          <CurrencyProvider>
            <Consumer />
          </CurrencyProvider>
        </div>
      )
    }

    const user = userEvent.setup()
    render(<Harness />)
    const beforeText = screen.getByTestId('formatted').textContent
    const initialCtx = snapshots[snapshots.length - 1]

    await user.click(screen.getByRole('button', { name: 'Switch USD' }))

    const afterText = screen.getByTestId('formatted').textContent
    const afterSwitchCtx = snapshots[snapshots.length - 1]
    expect(afterText).not.toBe(beforeText)
    expect(afterText).toMatch(/\$|USD/)
    expect(afterSwitchCtx).not.toBe(initialCtx)
    expect(afterSwitchCtx.format).not.toBe(initialCtx.format)

    // Unrelated parent re-render after switching must keep the new value stable.
    await user.click(screen.getByRole('button', { name: /Rerender/ }))
    const afterRerenderCtx = snapshots[snapshots.length - 1]
    expect(afterRerenderCtx).toBe(afterSwitchCtx)
    expect(afterRerenderCtx.format).toBe(afterSwitchCtx.format)
  })
})
