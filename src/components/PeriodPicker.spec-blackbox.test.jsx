import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import PeriodPicker from './PeriodPicker'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 2, 18, 12) })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('PeriodPicker', () => {
  it('navigates with previous and next buttons and disables beyond firstDay or today', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <PeriodPicker
        granularity="month"
        offset={0}
        onChange={onChange}
        firstDay={new Date(2026, 1, 10)}
      />
    )

    expect(screen.getByRole('button', { name: 'Next period' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Previous period' }))
    expect(onChange).toHaveBeenCalledWith('month', -1)

    onChange.mockClear()
    rerender(
      <PeriodPicker
        granularity="month"
        offset={-1}
        onChange={onChange}
        firstDay={new Date(2026, 1, 10)}
      />
    )

    expect(screen.getByRole('button', { name: 'Previous period' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Next period' }))
    expect(onChange).toHaveBeenCalledWith('month', 0)
  })

  it('opens the Show me sheet limited to periods between firstDay and today plus All time', () => {
    const onChange = vi.fn()
    render(
      <PeriodPicker
        granularity="month"
        offset={0}
        onChange={onChange}
        firstDay={new Date(2026, 1, 10)}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Change period$/ }))
    const dialog = screen.getByRole('dialog', { name: 'Show me' })

    expect(within(dialog).getByRole('button', { name: 'All time' })).toBeInTheDocument()
    expect(within(dialog).queryByText(/January 2026/i)).not.toBeInTheDocument()
    expect(within(dialog).queryByText(/April 2026/i)).not.toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'All time' }))
    expect(onChange).toHaveBeenCalledWith('all', 0)
  })

  it('moves periods with ArrowLeft and ArrowRight keys', () => {
    const onChange = vi.fn()
    render(
      <PeriodPicker
        granularity="month"
        offset={-1}
        onChange={onChange}
        firstDay={new Date(2025, 0, 1)}
      />
    )

    fireEvent.keyDown(document, { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenCalledWith('month', -2)

    onChange.mockClear()
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith('month', 0)
  })
})
