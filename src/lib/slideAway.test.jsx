import { StrictMode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { slideAway } from './slideAway'

const Sheet = () => (
  <div className="sheet-backdrop" data-own-keys ref={slideAway}>
    <div role="dialog" id="ask">
      <h2>Sure?</h2>
      <input name="word" defaultValue="" />
    </div>
  </div>
)
const picture = () => document.querySelector('.is-picture')
let reduced

beforeEach(() => {
  reduced = false
  vi.useFakeTimers()
  Element.prototype.animate = vi.fn()
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
})
afterEach(() => {
  delete Element.prototype.animate
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.querySelectorAll('.is-picture').forEach((p) => p.remove())
})

it('leaves a picture behind that nobody can use, for as long as it slides', async () => {
  const { rerender } = render(<Sheet />)
  screen.getByRole('textbox').value = 'DELETE'
  rerender(null)
  await act(async () => {})
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(picture()).toHaveClass('sheet-backdrop', 'is-leaving')
  expect(picture()).toHaveAttribute('aria-hidden', 'true')
  expect(picture().inert).toBe(true)
  expect(picture().querySelector('[id], [role], [name]')).toBeNull()
  expect(picture()).not.toHaveAttribute('data-own-keys')
  expect(picture().querySelector('input').value).toBe('DELETE')
  vi.advanceTimersByTime(300)
  expect(picture()).toBeNull()
})

it('leaves nothing while it is still open, nor with less motion', async () => {
  const { rerender } = render(
    <StrictMode>
      <Sheet />
    </StrictMode>
  )
  await act(async () => {})
  expect(picture()).toBeNull()
  reduced = true
  rerender(<StrictMode />)
  await act(async () => {})
  expect(picture()).toBeNull()
})
