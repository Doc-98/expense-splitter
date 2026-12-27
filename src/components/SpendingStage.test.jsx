import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import SpendingStage from './SpendingStage'
import { useSpendingStage } from '../lib/useSpendingStage'

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 1, 18, 12) }))
afterEach(() => vi.useRealTimers())

const food = { key: 'food', name: 'Food', color: '#111111' }
const fun = { key: 'fun', name: 'Fun', color: '#222222' }
const format = (n) => `CHF ${n.toFixed(2)}`

function Harness({ daily, rows, total }) {
  const { stage } = useSpendingStage({
    daily, rows, total, known: [food, fun], granularity: 'month', offset: 0, scope: 'CHF', label: 'Your share',
    whole: 'your share', comparison: null, before: '', format,
  })
  return <SpendingStage stage={stage} format={format} />
}
const show = () =>
  render(<Harness daily={{ '2026-02-03': { total: 20, categories: { food: 20 } } }} rows={[{ ...food, amount: 20 }]} total={20} />)

const stage = () => screen.getByRole('group', { name: /^Your share, / })
const middle = () => document.querySelector('.spending-ring-label').textContent
// On the ring: its middle is 122px down, and jsdom gives the stage no width.
const at = (x, y) => ({ clientX: x, clientY: y, pointerId: 1, button: 0, isPrimary: true })
const RIM = [107, 122]

it('picks what was tapped, a little unsteadily or not', () => {
  show()
  fireEvent.pointerDown(stage(), at(...RIM))
  fireEvent.pointerUp(stage(), at(RIM[0] + 2, RIM[1] + 5))
  expect(middle()).toBe('Food')
})

it('does nothing for a drag that goes up or down', () => {
  show()
  fireEvent.pointerDown(stage(), at(RIM[0], RIM[1] - 40))
  fireEvent.pointerMove(stage(), at(RIM[0] + 4, RIM[1] - 10))
  fireEvent.pointerUp(stage(), at(...RIM))
  expect(middle()).toBe('Your share')
})

it('answers the next touch when one is lost on the way', () => {
  show()
  fireEvent.pointerDown(stage(), at(...RIM))
  fireEvent.lostPointerCapture(stage(), { pointerId: 1 })
  expect(middle()).toBe('Your share')
  fireEvent.pointerDown(stage(), { ...at(...RIM), pointerId: 2 })
  fireEvent.pointerUp(stage(), { ...at(...RIM), pointerId: 2 })
  expect(middle()).toBe('Food')
})

it('makes room in the margin for the longest amount that can be on it', () => {
  // Bought and given back on the same day: nothing in all, 1200 of food.
  render(
    <Harness
      daily={{ '2026-02-03': { total: 0, categories: { food: 1200, fun: -1200 } } }}
      rows={[{ ...food, amount: 1200 }, { ...fun, amount: -1200 }]}
      total={0}
    />
  )
  act(() => {})
  const margin = document.querySelector('.spending-columns .spending-chart').style.getPropertyValue('--spending-margin')
  expect(document.querySelector('.spending-columns .spending-rule').textContent).toBe('CHF 1500')
  expect(margin).toContain('8ch')
})
