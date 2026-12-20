// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { CURRENCIES, DEFAULT_CURRENCY, currencyLabel, currencySymbol, formatMoney, normalizeCurrencyCode } from './currency'

describe('currency helpers', () => {
  it('exposes EUR as the default currency and keeps the original currencies first', () => {
    expect(DEFAULT_CURRENCY).toBe('EUR')
    expect(CURRENCIES.slice(0, 7).map((c) => c.code)).toEqual(['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD'])
  })

  it('normalizes valid 3-letter ISO codes and falls back to EUR otherwise', () => {
    expect(normalizeCurrencyCode(' jpy ')).toBe('JPY')
    expect(normalizeCurrencyCode('USD')).toBe('USD')
    expect(normalizeCurrencyCode('')).toBe('EUR')
    expect(normalizeCurrencyCode('12')).toBe('EUR')
    expect(normalizeCurrencyCode(null)).toBe('EUR')
  })

  it('formats money with the matching symbol and 2 decimal places', () => {
    expect(formatMoney(12.5, 'EUR')).toBe('€12.50')
    expect(formatMoney(12.5, 'USD')).toBe('$12.50')
    expect(formatMoney(1500, 'JPY')).toBe('¥1500.00')
    expect(formatMoney(-4.2, 'GBP')).toBe('£-4.20')
    expect(formatMoney(undefined, 'CHF')).toBe('Fr.0.00')
    expect(formatMoney(10, 'BRL')).toBe('BRL 10.00')
  })

  it('returns readable labels and symbols for known and unknown ISO codes', () => {
    expect(currencySymbol('EUR')).toBe('€')
    expect(currencySymbol('MXN')).toBe('MXN ')
    expect(currencyLabel('JPY')).toBe('Japanese Yen')
    expect(currencyLabel('MXN')).toBe('MXN')
  })
})
