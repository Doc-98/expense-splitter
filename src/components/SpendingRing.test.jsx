import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import SpendingRing from './SpendingRing'

const slices = [
  { key: 'food', color: '#111111', amount: 75 },
  { key: 'gum', color: '#333333', amount: 0.05 },
  { key: 'fun', color: '#222222', amount: 0 },
  { key: 'back', color: '#444444', amount: -5 },
]
const arcsOf = (props) => {
  const { container } = render(<SpendingRing slices={slices} whole={100} picked={[]} {...props} />)
  const arcs = [...container.querySelectorAll('.spending-ring-arc')]
  const by = (key) => arcs.find((a) => a.style.stroke === { food: 'rgb(17, 17, 17)', fun: 'rgb(34, 34, 34)', gum: 'rgb(51, 51, 51)', back: 'rgb(68, 68, 68)' }[key])
  return { arcs, by, length: (key) => parseFloat(by(key).style.strokeDasharray), start: (key) => -parseFloat(by(key).style.strokeDashoffset) }
}

describe('SpendingRing', () => {
  it('gives each category its part, nothing to an empty or refunded one, and a tiny one still seen', () => {
    const { length } = arcsOf()
    expect(length('food')).toBeCloseTo(74.2) // 75% less the gap
    expect(length('fun')).toBe(0)
    expect(length('gum')).toBe(0.6)
    expect(length('back')).toBe(0)
  })
  it('goes clockwise in the order of the list, without moving the arcs in the page', () => {
    const turned = [{ key: 'gum', color: '#333333', amount: 40 }, { key: 'food', color: '#111111', amount: 30 }]
    const first = arcsOf({ slices: turned })
    expect(first.start('gum')).toBeLessThan(first.start('food'))
    const second = arcsOf({ slices: [...turned].reverse() })
    expect(second.start('food')).toBeLessThan(second.start('gum'))
    expect(second.arcs.map((a) => a.style.stroke)).toEqual(first.arcs.map((a) => a.style.stroke))
  })
  it('makes the picked ones stand out and the rest fade', () => {
    const { by } = arcsOf({ picked: ['food', 'gum'] })
    expect(by('food')).toHaveClass('is-selected')
    expect(by('gum')).toHaveClass('is-selected')
    expect(by('fun')).toHaveClass('is-faded')
  })
  it('fills the ring with the only category there is, and draws nothing without any', () => {
    expect(arcsOf({ slices: [slices[0]], whole: 75 }).length('food')).toBe(100)
    expect(arcsOf({ whole: 0, slices: slices.map((s) => ({ ...s, amount: 0 })) }).arcs.map((a) => parseFloat(a.style.strokeDasharray))).toEqual([0, 0, 0, 0])
  })
})
