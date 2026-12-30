import { StrictMode, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { pictureOf, slideAway } from './slideAway'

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

it('never holds a typed password, only as many dots', () => {
  function Password() {
    const [typed, setTyped] = useState('')
    return <input type="password" aria-label="Password" value={typed} onChange={(e) => setTyped(e.target.value)} />
  }
  const { container } = render(<Password />)
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret1' } })
  // React keeps it in the attribute as well, which a copy would take along.
  expect(container.innerHTML).toContain('secret1')
  const copy = pictureOf(container)
  expect(copy.outerHTML).not.toContain('secret1')
  expect(copy.querySelector('input').value).toBe('•'.repeat(7))
})
