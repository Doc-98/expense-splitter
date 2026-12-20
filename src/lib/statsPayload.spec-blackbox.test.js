// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { accountStatsByCurrency, overallBalanceByCurrency } from './statsPayload'

const RANGE = { start: new Date(2000, 0, 1), end: new Date(2100, 0, 1) }

const grp = (id, cur, balance, extra = {}) => ({
  id,
  name: `Group ${id}`,
  is_personal: false,
  member_id: `m-${id}`,
  balance,
  currency_code: cur,
  ...extra,
})

function mixedPayload() {
  return {
    version: 1,
    time_zone: 'UTC',
    groups: [grp('e1', 'EUR', 2000), grp('e2', 'EUR', -500), grp('u1', 'USD', -300)],
    departed: [
      {
        group_id: 'j1',
        group_name: 'Tokyo trip',
        currency_code: 'JPY',
        balance: -5000,
        days: [{ day: '2026-02-03', paid: 1000, consumed: 600, categories: {} }],
      },
    ],
    categories: [],
    days: [
      { day: '2026-02-01', group_id: 'e1', paid: 1000, consumed: 400, categories: {} },
      { day: '2026-02-02', group_id: 'e2', paid: 300, consumed: 100, categories: {} },
      { day: '2026-02-02', group_id: 'u1', paid: 500, consumed: 250, categories: {} },
    ],
  }
}

// Normalises either an array of { currencyCode, ... } or a { CODE: ... } object.
function entries(result) {
  if (Array.isArray(result)) return Object.fromEntries(result.map((r) => [r.currencyCode ?? r.currency_code ?? r.currency ?? r.code, r]))
  return result
}
const num = (v, key) => (typeof v === 'number' ? v : v?.[key])

describe('overallBalanceByCurrency', () => {
  it('returns one balance per currency, never summed', () => {
    const r = entries(overallBalanceByCurrency(mixedPayload()))
    expect(Object.keys(r).sort()).toEqual(['EUR', 'JPY', 'USD'])
    // integer cents in payload; accept cents or major units
    const eur = num(r.EUR, 'balance')
    expect([1500, 15]).toContain(eur)
    expect([-300, -3]).toContain(num(r.USD, 'balance'))
    expect([-5000, -50]).toContain(num(r.JPY, 'balance'))
  })

  it('brief edge case: returns an object keyed by currency code', () => {
    const r = overallBalanceByCurrency(mixedPayload())
    expect(Array.isArray(r)).toBe(false)
    expect(Object.keys(r).sort()).toEqual(['EUR', 'JPY', 'USD'])
  })

  it('single-currency payload yields exactly one currency', () => {
    const p = mixedPayload()
    p.groups = [grp('e1', 'EUR', 700), grp('e2', 'EUR', 300)]
    p.departed = []
    const r = entries(overallBalanceByCurrency(p))
    expect(Object.keys(r)).toEqual(['EUR'])
    expect([1000, 10]).toContain(num(r.EUR, 'balance'))
  })

  it('a departed group keeps its own currency', () => {
    const r = entries(overallBalanceByCurrency(mixedPayload()))
    expect(num(r.JPY, 'balance')).toBeLessThan(0)
    expect(num(r.EUR, 'balance')).toBeGreaterThan(0)
  })

  it('balances of one currency do not leak into another', () => {
    const p = mixedPayload()
    p.groups.push(grp('u2', 'USD', 100))
    const r = entries(overallBalanceByCurrency(p))
    expect([-200, -2]).toContain(num(r.USD, 'balance'))
    expect([1500, 15]).toContain(num(r.EUR, 'balance'))
  })
})

describe('accountStatsByCurrency', () => {
  it('splits fronted and share per currency from that currency\'s groups only', () => {
    const r = entries(accountStatsByCurrency(mixedPayload(), RANGE))
    expect(Object.keys(r).sort()).toEqual(['EUR', 'JPY', 'USD'])
    // cents or major units
    const scale = r.EUR.paid > 100 ? 100 : 1
    expect(r.EUR.paid * (100 / scale)).toBe(1300)
    expect(r.EUR.consumed * (100 / scale)).toBe(500)
    expect(r.USD.paid * (100 / scale)).toBe(500)
    expect(r.USD.consumed * (100 / scale)).toBe(250)
    expect(r.JPY.paid * (100 / scale)).toBe(1000)
    expect(r.JPY.consumed * (100 / scale)).toBe(600)
  })

  it('single-currency payload yields exactly one currency entry', () => {
    const p = mixedPayload()
    p.groups = p.groups.filter((g) => g.currency_code === 'EUR')
    p.departed = []
    p.days = p.days.filter((d) => d.group_id.startsWith('e'))
    const r = entries(accountStatsByCurrency(p, RANGE))
    expect(Object.keys(r)).toEqual(['EUR'])
  })

  it('departed group keeps its own currency (not folded into a live one)', () => {
    const r = entries(accountStatsByCurrency(mixedPayload(), RANGE))
    const eurGroups = JSON.stringify(r.EUR)
    expect(eurGroups).not.toContain('Tokyo trip')
    expect(JSON.stringify(r.JPY)).toContain('Tokyo trip')
  })

  it('excludes days outside the range for every currency', () => {
    const narrow = { start: new Date(2026, 1, 2), end: new Date(2026, 1, 3) }
    const r = entries(accountStatsByCurrency(mixedPayload(), narrow))
    expect(r.EUR?.paid ?? 0).toBeLessThanOrEqual(3)
    expect(r.JPY?.paid ?? 0).toBeLessThanOrEqual(10)
  })

  it('empty payload yields no currencies', () => {
    const r = entries(accountStatsByCurrency({ version: 1, time_zone: 'UTC', groups: [], departed: [], categories: [], days: [] }, RANGE))
    expect(Object.keys(r ?? {})).toHaveLength(0)
  })
})
