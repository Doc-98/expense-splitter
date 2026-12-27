import { describe, expect, it } from 'vitest'
import { springStep, turnsFor, viewDistances, viewOf } from './useStageTurn'

describe('the stage as a wheel of three', () => {
  it('goes round for ever, both ways', () => {
    expect([-4, -3, -1, 0, 1, 2, 3, 7].map(viewOf)).toEqual([2, 0, 2, 0, 1, 2, 0, 1])
  })
  it('has the views one step to either side of the one shown', () => {
    expect(viewDistances(0)).toEqual([0, 1, -1])
    expect(viewDistances(4)).toEqual([-1, 0, 1])
    expect(viewDistances(-1.25).map((d) => Math.abs(d)).toSorted()).toEqual([0.25, 0.75, 1.25])
  })
})

describe('letting go of a swipe', () => {
  it('turns on a flick, however short', () => {
    expect(turnsFor({ distance: -20, speed: -0.6 })).toBe(1)
    expect(turnsFor({ distance: 20, speed: 0.6 })).toBe(-1)
    expect(turnsFor({ distance: -8, speed: -0.6 })).toBe(0)
  })
  it('turns on a slow drag once it has come far enough', () => {
    expect(turnsFor({ distance: -90, speed: 0 })).toBe(1)
    expect(turnsFor({ distance: 40, speed: 0.1 })).toBe(0)
  })
  it('stays when flicked back the way it came, unless it was caught mid-turn', () => {
    expect(turnsFor({ distance: -90, speed: 0.6 })).toBe(0)
    expect(turnsFor({ distance: -4, speed: -0.6, moving: true })).toBe(1)
  })
})

it('comes to rest without going past, from a standstill or a flick', () => {
  for (const start of [0, 9]) {
    let [at, speed] = [0.4, start === 0 ? 0 : 3]
    for (let i = 0; i < 90; i++) [at, speed] = springStep(at, speed, 1, 1 / 60)
    expect(at).toBeCloseTo(1, 2)
  }
})
