import { describe, expect, it } from 'vitest'
import { round2, roundCents } from './money'

describe('roundCents', () => {
  it('rounds exact half cents away from zero on both sides', () => {
    expect(roundCents(2.01 / 2)).toBe(101)
    expect(roundCents(-0.01 / 2)).toBe(-1)
    expect(roundCents(0.005)).toBe(1)
    expect(roundCents(-0.005)).toBe(-1)
    expect(roundCents(-2.01 / 2)).toBe(-101)
  })

  it('is not fooled by float noise just under a half cent', () => {
    expect(1.005 * 100).toBeLessThan(100.5) // the noise this guards against
    expect(roundCents(1.005)).toBe(101)
    expect(roundCents(0.015)).toBe(2)
    expect(roundCents(0.285)).toBe(29)
    expect(roundCents(-1.005)).toBe(-101)
  })

  it('rounds non-halves to the nearest cent', () => {
    expect(roundCents(10 / 3)).toBe(333)
    expect(roundCents(20 / 3)).toBe(667)
    expect(roundCents(-10 / 3)).toBe(-333)
    expect(roundCents(0.004)).toBe(0)
    expect(roundCents(0.0051)).toBe(1)
    expect(roundCents(0.1 + 0.2)).toBe(30)
  })

  it('never returns negative zero and tolerates junk', () => {
    expect(Object.is(roundCents(-0.004), 0)).toBe(true)
    expect(Object.is(roundCents(-0), 0)).toBe(true)
    expect(roundCents(NaN)).toBe(0)
    expect(roundCents(undefined)).toBe(0)
    expect(roundCents('12.345')).toBe(1235)
  })

  it('stays exact for sums of many per-person portions', () => {
    let sum = 0
    for (let i = 0; i < 100; i++) sum += 0.1 / 4 // 0.025 each time, 2.5 in total
    expect(roundCents(sum)).toBe(250)
    expect(roundCents(1234567.895)).toBe(123456790)
  })
})

describe('round2', () => {
  it('returns euros with at most two decimals', () => {
    expect(round2(2.01 / 2)).toBe(1.01)
    expect(round2(-0.01 / 2)).toBe(-0.01)
    expect(round2(10 / 3)).toBe(3.33)
    expect(round2(-7)).toBe(-7)
    expect(Object.is(round2(-0.001), 0)).toBe(true)
  })
})
