import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { InkProvider } from './InkProvider'
import { useInk } from './InkContext'

const onCovered = vi.fn()
function Page({ stay }) {
  const { covering, spill } = useInk()
  return (
    <button onClick={() => spill({ from: { x: 5, y: 5 }, title: 'Groceries', amount: '€18.47', onCovered, stay })}>
      {covering ? 'Covered' : 'Clear'}
    </button>
  )
}
const open = () => {
  render(<InkProvider><Page /></InkProvider>)
  fireEvent.click(screen.getByText('Clear'))
}
const ink = () => screen.queryByRole('button', { name: /Tap to skip/ })

beforeEach(() => {
  onCovered.mockReset()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  delete window.matchMedia
})

describe('ink', () => {
  it('says the words, changes the page once, and goes away', () => {
    open()
    expect(ink()).toHaveAccessibleName('Groceries, €18.47. Tap to skip.')
    expect(screen.getByText('Covered')).toBeInTheDocument()
    expect(onCovered).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(900))
    expect(onCovered).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(4000))
    expect(onCovered).toHaveBeenCalledTimes(1)
    expect(ink()).not.toBeInTheDocument()
    expect(screen.getByText('Clear')).toBeInTheDocument()
  })

  it('skips to the end on a tap', () => {
    open()
    fireEvent.click(ink())
    expect(onCovered).toHaveBeenCalledTimes(1)
    expect(ink()).not.toBeInTheDocument()
  })

  it('only changes the page when less motion is asked for', () => {
    window.matchMedia = () => ({ matches: true })
    open()
    expect(onCovered).toHaveBeenCalledTimes(1)
    expect(ink()).not.toBeInTheDocument()
  })
})
