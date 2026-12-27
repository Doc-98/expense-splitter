// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { turnsFor, viewOf } from './useStageTurn'

describe('viewOf', () => {
  it('maps turns to 0, 1, 2 wrapping around in both directions', () => {
    expect(viewOf(0)).toBe(0)
    expect(viewOf(1)).toBe(1)
    expect(viewOf(2)).toBe(2)
    expect(viewOf(3)).toBe(0)
    expect(viewOf(4)).toBe(1)
    expect(viewOf(5)).toBe(2)
    expect(viewOf(-1)).toBe(2)
    expect(viewOf(-2)).toBe(1)
    expect(viewOf(-3)).toBe(0)
    expect(viewOf(-4)).toBe(2)
  })
})

describe('turnsFor', () => {
  it('turns when dragged further than 55px in either direction', () => {
    expect(turnsFor({ distance: -56, speed: 0, moving: false })).toBe(1)
    expect(turnsFor({ distance: 56, speed: 0, moving: false })).toBe(-1)
    expect(turnsFor({ distance: -55, speed: 0, moving: false })).toBe(0)
    expect(turnsFor({ distance: 55, speed: 0, moving: false })).toBe(0)
  })

  it('turns on a quick flick past 12px over 0.25px/ms in the same direction', () => {
    expect(turnsFor({ distance: -13, speed: -0.26, moving: false })).toBe(1)
    expect(turnsFor({ distance: 13, speed: 0.26, moving: false })).toBe(-1)
    expect(turnsFor({ distance: -12, speed: -0.5, moving: false })).toBe(0)
    expect(turnsFor({ distance: 12, speed: 0.5, moving: false })).toBe(0)
    expect(turnsFor({ distance: -30, speed: -0.25, moving: false })).toBe(0)
    expect(turnsFor({ distance: 30, speed: 0.25, moving: false })).toBe(0)
  })

  it('ignores a quick flick going back the way it came', () => {
    expect(turnsFor({ distance: -30, speed: 0.5, moving: false })).toBe(0)
    expect(turnsFor({ distance: 30, speed: -0.5, moving: false })).toBe(0)
  })

  it('counts any quick flick when caught in the middle of a turn', () => {
    expect(turnsFor({ distance: 0, speed: -0.3, moving: true })).toBe(1)
    expect(turnsFor({ distance: 5, speed: 0.3, moving: true })).toBe(-1)
    expect(turnsFor({ distance: 0, speed: -0.1, moving: true })).toBe(0)
  })
})
