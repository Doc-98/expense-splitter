import { describe, expect, it } from 'vitest'
import { rollFrom } from './rollingAmounts'

describe('rollFrom', () => {
  it('puts the digits of one amount in the shape of the other', () => {
    expect(rollFrom('€0.00', '€44.15')).toBe('€00.00')
    expect(rollFrom('€20.00', '€1,044.15')).toBe('€0,020.00')
    expect(rollFrom('€20.00', '€44.15')).toBe('€20.00')
  })

  it('leaves out what has no place in a shorter one', () => {
    expect(rollFrom('€120.50', '€4.15')).toBe('€0.50')
  })
})
