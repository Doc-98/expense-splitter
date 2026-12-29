// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { formatMoney } from './currency'

describe('formatMoney (black-box refund and sign rules)', () => {
  it('places the minus sign before the currency symbol for negative amounts across currencies', () => {
    expect(formatMoney(-8, 'EUR')).toBe('-€8.00')
    expect(formatMoney(-10, 'EUR')).toBe('-€10.00')
    expect(formatMoney(-5, 'EUR')).toBe('-€5.00')
    expect(formatMoney(-5, 'USD')).toBe('-$5.00')
    expect(formatMoney(-10, 'GBP')).toBe('-£10.00')

    const jpy = formatMoney(-500, 'JPY')
    expect(jpy).toMatch(/^-¥/)
    expect(jpy).not.toContain('¥-')
  })

  it('drops the minus sign for negative zero and values that round to zero', () => {
    expect(formatMoney(-0, 'EUR')).toBe('€0.00')
    expect(formatMoney(-0.001, 'EUR')).toBe('€0.00')
    expect(formatMoney(-0.004, 'EUR')).toBe('€0.00')
    expect(formatMoney(-0.004, 'USD')).toBe('$0.00')
    expect(formatMoney(-0.004, 'GBP')).toBe('£0.00')
  })

  it('keeps the minus sign for negative values that round away from zero', () => {
    expect(formatMoney(-0.005, 'EUR')).toBe('-€0.01')
    expect(formatMoney(-0.01, 'EUR')).toBe('-€0.01')
    expect(formatMoney(-0.005, 'USD')).toBe('-$0.01')
    expect(formatMoney(-0.01, 'GBP')).toBe('-£0.01')
  })

  it('keeps positive and zero amounts unchanged with no minus sign', () => {
    expect(formatMoney(0, 'EUR')).toBe('€0.00')
    expect(formatMoney(8, 'EUR')).toBe('€8.00')
    expect(formatMoney(10.5, 'USD')).toBe('$10.50')
    expect(formatMoney(48, 'GBP')).toBe('£48.00')
  })

  it('formats odd cents and large values with the minus before the symbol', () => {
    expect(formatMoney(-3.33, 'EUR')).toBe('-€3.33')
    expect(formatMoney(-3.34, 'EUR')).toBe('-€3.34')
    expect(formatMoney(-123456.78, 'EUR')).toMatch(/^-€123[,. ]?456\.78$/)
    expect(formatMoney(123456.78, 'EUR')).toMatch(/^€123[,. ]?456\.78$/)
    expect(formatMoney(-123456.78, 'USD')).toMatch(/^-\$123[,. ]?456\.78$/)
  })
})
