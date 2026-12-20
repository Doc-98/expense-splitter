// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { CURRENCIES, formatMoney, currencySymbol } from './currency'

const codesOf = () => CURRENCIES.map((c) => (typeof c === 'string' ? c : c.code ?? c.currency_code ?? c.value))

describe('CURRENCIES', () => {
  it('lists the required codes as 3-letter uppercase', () => {
    const codes = codesOf()
    for (const code of ['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK']) {
      expect(codes).toContain(code)
    }
    for (const code of codes) expect(code).toMatch(/^[A-Z]{3}$/)
  })
})

describe('currencySymbol', () => {
  it.each([
    ['EUR', '€'],
    ['USD', '$'],
    ['GBP', '£'],
  ])('%s -> %s', (code, sym) => {
    expect(currencySymbol(code)).toBe(sym)
  })

  it('JPY is a yen sign or the code', () => {
    expect(['¥', '￥', 'JPY', 'JP¥']).toContain(currencySymbol('JPY'))
  })
})

describe('formatMoney', () => {
  it('formats EUR with symbol and 2 decimals', () => {
    const s = formatMoney(1234.5, 'EUR')
    expect(s).toContain('€')
    expect(s).toMatch(/1\D?234\D50|1234\D50/)
  })

  it('formats USD and GBP with their symbols', () => {
    expect(formatMoney(10, 'USD')).toContain('$')
    expect(formatMoney(10, 'GBP')).toContain('£')
  })

  it('formats JPY with a yen symbol/code and consistent decimals', () => {
    const s = formatMoney(1500, 'JPY')
    expect(s).toMatch(/¥|￥|JPY/)
    expect(s).toMatch(/1\D?500/)
    // either no fractional digits or exactly 2
    expect(s).toMatch(/1\D?500(\D*$|[.,]00)/)
  })

  it('handles zero and rounds odd cents', () => {
    expect(formatMoney(0, 'EUR')).toMatch(/0\D00/)
    expect(formatMoney(0.005 + 1, 'EUR')).toMatch(/1\D0[01]/)
    expect(formatMoney(2.999, 'USD')).toMatch(/3\D00/)
  })

  it('formats negative amounts with a minus and the symbol', () => {
    const s = formatMoney(-12.34, 'EUR')
    expect(s).toMatch(/[-−–]/)
    expect(s).toContain('€')
    expect(s).toMatch(/12\D34/)
  })

  it('is not the same string for different currencies', () => {
    expect(formatMoney(5, 'EUR')).not.toBe(formatMoney(5, 'USD'))
  })
})
