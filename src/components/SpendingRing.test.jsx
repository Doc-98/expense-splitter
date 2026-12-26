import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import SpendingRing from './SpendingRing'

const slices = [
  { key: 'food', name: 'Food', color: '#111111', amount: 75 },
  { key: 'fun', name: 'Fun', color: '#222222', amount: 0 },
  { key: 'gum', name: 'Gum', color: '#333333', amount: 0.05 },
  { key: 'back', name: 'Refunds', color: '#444444', amount: -5 },
]
function renderRing(props) {
  const onSelect = vi.fn()
  const { container } = render(
    <SpendingRing label="Your share" whole="your share" total={100} slices={slices} selected={null} onSelect={onSelect} note="Same as November" noteTone="muted" format={(n) => `€${n.toFixed(2)}`} {...props} />
  )
  const arcs = [...container.querySelectorAll('.spending-ring-arc')]
  return { onSelect, arcs, lengths: arcs.map((a) => parseFloat(a.style.strokeDasharray)), middle: container.querySelector('.spending-ring-middle') }
}

describe('SpendingRing', () => {
  it('gives each category its part, keeps the empty ones in place, and a tiny one still seen', () => {
    const { lengths } = renderRing()
    expect(lengths[0]).toBeCloseTo(74.2) // 75% less the gap
    expect(lengths[1]).toBe(0)
    expect(lengths[2]).toBe(0.6)
    expect(lengths[3]).toBe(0)
  })
  it('never goes past a full ring when a refund makes the total smaller than its parts', () => {
    const { lengths } = renderRing({ total: 60, slices: [slices[0]] })
    expect(lengths).toEqual([100])
  })
  it('puts the chosen category in the middle, as a part of the whole', () => {
    const { middle, arcs, onSelect } = renderRing({ selected: 'food' })
    expect(middle).toHaveTextContent('Food')
    expect(middle).toHaveTextContent('€75.00')
    expect(middle).toHaveTextContent('75% of your share')
    fireEvent.click(arcs[0])
    expect(onSelect).toHaveBeenLastCalledWith(null)
    fireEvent.click(arcs[2])
    expect(onSelect).toHaveBeenLastCalledWith('gum')
  })
  it('draws nothing for a period with nothing in it', () => {
    const { lengths, middle } = renderRing({ total: 0, slices: slices.map((s) => ({ ...s, amount: 0 })) })
    expect(lengths).toEqual([0, 0, 0, 0])
    expect(middle).toHaveTextContent('€0.00')
  })
})
