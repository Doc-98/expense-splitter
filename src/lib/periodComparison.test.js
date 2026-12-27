// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { comparePeriods, comparisonTone, describeComparison } from './periodComparison'

const say = (current, previous) => describeComparison(comparePeriods(current, previous), 'November')

describe('describeComparison', () => {
  it('says how much more or less, in whole percents', () => {
    expect(say(117.3, 100)).toBe('17% more than November')
    expect(say(80, 100)).toBe('20% less than November')
  })
  it('never rounds a small change down to none', () => {
    expect(say(100.4, 100)).toBe('0.4% more than November')
  })
  it('has words for no change, nothing before, and nothing at all', () => {
    expect(say(100, 100)).toBe('Same as November')
    expect(say(10, 0)).toBe('Nothing in November')
    expect(say(0, 0)).toBe('')
  })
  it("doesn't call a period with more refunded than spent nothing", () => {
    expect(say(20, -50)).toBe('')
  })
})

describe('comparisonTone', () => {
  it('is red for spending more, green for less', () => {
    expect(comparisonTone(comparePeriods(2, 1))).toBe('balance-negative')
    expect(comparisonTone(comparePeriods(1, 2))).toBe('balance-positive')
    expect(comparisonTone(comparePeriods(1, 1))).toBe('muted')
  })
})
