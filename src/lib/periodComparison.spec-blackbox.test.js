// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { comparePeriods, describeComparison } from './periodComparison'

describe('periodComparison', () => {
  it('describes percentage decrease and increase against the previous period name', () => {
    expect(describeComparison(comparePeriods(78, 100), 'November')).toBe('22% less than November')
    expect(describeComparison(comparePeriods(125, 100), 'November')).toBe('25% more than November')
  })

  it('handles exact-cent sums cleanly without floating-point noise', () => {
    expect(describeComparison(comparePeriods(6.66, 3.33), 'January')).toBe('100% more than January')
  })

  it('handles equal periods without misleading more/less wording', () => {
    const text = describeComparison(comparePeriods(50, 50), 'October')
    expect(text).not.toMatch(/NaN|Infinity/)
    expect(text).not.toMatch(/more than|less than/i)
  })

  it('does not emit NaN or Infinity when the previous period is zero or null', () => {
    const zeroText = describeComparison(comparePeriods(20, 0), 'January')
    const nullText = describeComparison(comparePeriods(20, null), 'January')
    for (const text of [zeroText, nullText]) {
      if (text !== null && text !== undefined) {
        expect(String(text)).not.toMatch(/NaN|Infinity/)
      }
    }
  })

  it('handles negative refund periods without NaN or Infinity', () => {
    const text = describeComparison(comparePeriods(-10, 50), 'January')
    if (text !== null && text !== undefined) {
      expect(String(text)).not.toMatch(/NaN|Infinity/)
    }
  })
})
