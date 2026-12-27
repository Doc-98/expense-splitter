import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, render, renderHook } from '@testing-library/react'
import { createElement } from 'react'
import SpendingColumns from '../components/SpendingColumns'
import { COLUMNS, useSpendingStage } from './useSpendingStage'

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 1, 18, 12) }))
afterEach(() => vi.useRealTimers())

// February: food bought on the 3rd and more than all of it given back on
// the 10th, and a night out in between.
const daily = {
  '2026-02-03': { total: 20, categories: { food: 20 } },
  '2026-02-05': { total: 60, categories: { fun: 60 } },
  '2026-02-10': { total: -25, categories: { food: -25 } },
}
const food = { key: 'food', name: 'Food', color: '#111111' }
const fun = { key: 'fun', name: 'Fun', color: '#222222' }
const format = (n) => `€${n.toFixed(2)}`
const props = {
  daily, granularity: 'month', offset: 0, scope: 'EUR', known: [food, fun], total: 55, label: 'Your share',
  rows: [{ ...fun, amount: 60 }, { ...food, amount: -5 }], whole: 'your share', comparison: null, before: '', format,
}

it('leaves out a percentage that a refund would push past the whole', () => {
  const { result } = renderHook(() => useSpendingStage(props))
  act(() => result.current.stage.onPick('fun'))
  expect(result.current.stage.middle).toMatchObject({ name: 'Fun', amount: 60, note: '' })
  act(() => result.current.stage.onPick(null))
  act(() => result.current.stage.onTurn(COLUMNS))
  act(() => result.current.stage.onRead(4))
  expect(result.current.stage.middle).toMatchObject({ amount: 60, note: '' })
  act(() => result.current.stage.onRead(2))
  expect(result.current.stage.middle).toMatchObject({ amount: 20, note: '36% of February' })
})

it("draws a day's spending even when the category was refunded over the month", () => {
  const { result } = renderHook(() => useSpendingStage(props))
  const { views, order } = result.current.stage
  const { container } = render(createElement(SpendingColumns, { views, order, picked: [], point: null, format }))
  const piece = container.querySelectorAll('.spending-column')[2].querySelector('.spending-stack span')
  expect(parseFloat(piece.style.height)).toBeGreaterThan(20)
})
