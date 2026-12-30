// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { CURRENCIES, DEFAULT_CURRENCY, currencyLabel, currencySymbol, formatMoney, normalizeCurrencyCode, balanceDirection, balancePhrase } from './currency'

describe('currency helpers', () => {
  it('exposes EUR as the default currency and lists all required 3-letter ISO codes', () => {
    expect(DEFAULT_CURRENCY).toBe('EUR')
    const codes = CURRENCIES.map((c) => c.code)
    expect(codes.slice(0, 7)).toEqual(['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD'])
    for (const code of ['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK']) {
      expect(codes).toContain(code)
    }
    for (const code of codes) expect(code).toMatch(/^[A-Z]{3}$/)
  })

  it('normalizes valid 3-letter ISO codes and falls back to EUR otherwise', () => {
    expect(normalizeCurrencyCode(' jpy ')).toBe('JPY')
    expect(normalizeCurrencyCode('USD')).toBe('USD')
    expect(normalizeCurrencyCode('')).toBe('EUR')
    expect(normalizeCurrencyCode('12')).toBe('EUR')
    expect(normalizeCurrencyCode(null)).toBe('EUR')
  })

  it('formats money with the matching symbol, 2 decimal places, rounding, and negatives', () => {
    expect(formatMoney(12.5, 'EUR')).toBe('€12.50')
    expect(formatMoney(12.5, 'USD')).toBe('$12.50')
    expect(formatMoney(1500, 'JPY')).toBe('¥1500.00')
    expect(formatMoney(0, 'EUR')).toBe('€0.00')
    expect(formatMoney(2.999, 'USD')).toBe('$3.00')
    expect(formatMoney(-4.2, 'GBP')).toBe('-£4.20')
    expect(formatMoney(-0.001, 'EUR')).toBe('€0.00')
    expect(formatMoney(undefined, 'CHF')).toBe('Fr.0.00')
    expect(formatMoney(10, 'BRL')).toBe('BRL 10.00')
    expect(formatMoney(5, 'EUR')).not.toBe(formatMoney(5, 'USD'))
  })

  it('says a balance in words, never with a plus or minus sign', () => {
    const euros = (n) => formatMoney(n, 'EUR')
    expect(balancePhrase(20, euros)).toBe("you're owed €20.00")
    expect(balancePhrase(-12.34, euros)).toBe('you owe €12.34')
    expect(balancePhrase(0, euros)).toBe('all even')
    // Less than half a cent is nothing, and both ways count alike.
    expect([0.0049, -0.0049, -0].map(balanceDirection)).toEqual(['all even', 'all even', 'all even'])
    expect([0.005, -0.005].map(balanceDirection)).toEqual(["you're owed", 'you owe'])
  })

  it('returns readable labels and symbols for known and unknown ISO codes', () => {
    expect(currencySymbol('EUR')).toBe('€')
    expect(currencySymbol('MXN')).toBe('MXN ')
    expect(currencyLabel('JPY')).toBe('Japanese Yen')
    expect(currencyLabel('MXN')).toBe('MXN')
  })
})
