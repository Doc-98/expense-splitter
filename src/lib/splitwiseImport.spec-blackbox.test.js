// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { parseSplitwiseCsv } from './splitwiseImport'

const HEADER = 'Date,Description,Category,Cost,Currency,Mara,Theo,Nisha'
const csv = (...rows) => [HEADER, ...rows].join('\n')

describe('parseSplitwiseCsv — file-level checks', () => {
  it('reports a problem for empty, whitespace-only, header-only, or non-Splitwise files', () => {
    expect(parseSplitwiseCsv('', 'EUR').problem).toBeTruthy()
    expect(parseSplitwiseCsv('   \n  ', 'EUR').problem).toBeTruthy()
    expect(parseSplitwiseCsv(HEADER, 'EUR').problem).toBeTruthy()
    const bad = parseSplitwiseCsv('Item,Price\nTea,3.00', 'EUR')
    expect(bad.problem).toBeTruthy()
    expect(bad.entries).toEqual([])
  })

  it('reports the exact message when every entry is in another currency', () => {
    const out = parseSplitwiseCsv(
      csv(
        '2026-03-05,Bakery,Food,12.00,EUR,6.00,-6.00,0.00',
        '2026-03-06,Bus,Transit,4.00,EUR,-2.00,2.00,0.00'
      ),
      'GBP'
    )
    expect(out.problem).toBe('Everything in this file is in EUR, and this group counts in GBP.')
    expect(out.entries).toEqual([])
    expect(out.elsewhere).toEqual({ EUR: 2 })
  })

  it('keeps matching-currency rows, counts other currencies separately, and ignores Total balance currency', () => {
    const out = parseSplitwiseCsv(
      csv(
        '2026-03-05,Train,Transit,20.00,EUR,10.00,-10.00,0.00',
        '2026-03-06,Coffee,Food,5.00,USD,2.50,-2.50,0.00',
        '2026-03-07,Snack,Food,3.00,USD,-1.50,1.50,0.00',
        '2026-03-08,Metro,Transit,500,JPY,250,-250,0',
        ',Total balance,,,EUR,10.00,-10.00,0.00'
      ),
      'EUR'
    )
    expect(out.problem).toBeNull()
    expect(out.entries).toHaveLength(1)
    expect(out.entries[0].title).toBe('Train')
    expect(out.elsewhere).toEqual({ USD: 2, JPY: 1 })
    expect(out.totals).toEqual({ Mara: 1000, Theo: -1000, Nisha: 0 })
  })

  it('matches headers case-insensitively, trims people names, drops blank headers, and strips UTF-8 BOM', () => {
    const text = '\uFEFFDATE,description,CATEGORY,Cost,CURRENCY, Mara ,Theo,\n2026-03-05,Tea,Cafe,6.00,EUR,3.00,-3.00,'
    const out = parseSplitwiseCsv(text, 'EUR')
    expect(out.problem).toBeNull()
    expect(out.people).toEqual(['Mara', 'Theo'])
    expect(out.entries).toHaveLength(1)
    expect(out.entries[0].cost).toBe(600)
  })
})

describe('parseSplitwiseCsv — bills', () => {
  it('reconstructs single payer and shares in cents from net balances', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Dinner,Dining out,30.00,EUR,20.00,-10.00,-10.00'), 'EUR')
    expect(out.problem).toBeNull()
    expect(out.unread).toEqual([])
    expect(out.entries).toHaveLength(1)
    expect(out.entries[0]).toMatchObject({
      kind: 'bill',
      day: '2026-03-05',
      title: 'Dinner',
      category: 'Dining out',
      cost: 3000,
      payer: 'Mara',
      shares: { Mara: 1000, Theo: 1000, Nisha: 1000 },
    })
    expect(out.entries[0].key).toBeTruthy()
  })

  it('gives the payer zero share when they consumed nothing', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Loan,General,20.00,EUR,20.00,-20.00,0.00'), 'EUR')
    const bill = out.entries[0]
    expect(bill.kind).toBe('bill')
    expect(bill.payer).toBe('Mara')
    expect(bill.shares.Theo).toBe(2000)
    expect(bill.shares.Mara ?? 0).toBe(0)
    expect(bill.shares.Nisha ?? 0).toBe(0)
  })

  it('handles odd-cent splits so shares sum exactly to cost in cents', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Groceries,Food,10.00,EUR,6.67,-3.33,-3.34'), 'EUR')
    const bill = out.entries[0]
    expect(bill.cost).toBe(1000)
    expect(bill.shares).toEqual({ Mara: 333, Theo: 333, Nisha: 334 })
    const sum = Object.values(bill.shares).reduce((a, b) => a + b, 0)
    expect(sum).toBe(bill.cost)
  })

  it('handles a 0.01 amount accurately', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Penny,General,0.01,EUR,0.01,-0.01,0'), 'EUR')
    expect(out.entries[0]).toMatchObject({ kind: 'bill', cost: 1, payer: 'Mara' })
    expect(out.entries[0].shares.Theo).toBe(1)
  })

  it('handles quoted fields with commas, escaped quotes, newlines, CRLF endings, and blank cells', () => {
    const raw = [
      HEADER,
      '2026-03-05,"Pizza, ""Corner""\nlate",Food,10.00,EUR,5.00,-5.00,',
      '2026-03-06,Cab,Transit,4.00,EUR,-2.00,2.00,0',
    ].join('\r\n')
    const out = parseSplitwiseCsv(raw, 'EUR')
    expect(out.entries).toHaveLength(2)
    expect(out.entries[0].title).toBe('Pizza, "Corner"\nlate')
    expect(out.entries[0].shares).toEqual({ Mara: 500, Theo: 500 })
    expect(out.entries[1].payer).toBe('Theo')
  })

  it('gives deterministic keys and distinguishes two identical rows on the same day', () => {
    const text = csv(
      '2026-03-05,Espresso,Cafe,2.50,EUR,1.25,-1.25,0',
      '2026-03-05,Espresso,Cafe,2.50,EUR,1.25,-1.25,0'
    )
    const first = parseSplitwiseCsv(text, 'EUR')
    const second = parseSplitwiseCsv(text, 'EUR')
    expect(first.entries[0].key).toBe(second.entries[0].key)
    expect(first.entries[1].key).toBe(second.entries[1].key)
    expect(first.entries[0].key).not.toBe(first.entries[1].key)
  })

  it('handles rows without a Category column or cut short before trailing Category', () => {
    const trailing = [
      'Date,Description,Cost,Currency,Mara,Theo,Category',
      '2026-03-05,Mara paid Theo,18.00,EUR,18.00,-18.00',
      '2026-03-06,Bakery,14.00,EUR,7.00,-7.00,   ',
    ].join('\n')
    const out = parseSplitwiseCsv(trailing, 'EUR')
    expect(out.entries).toHaveLength(2)
    expect(out.entries[0]).toMatchObject({ kind: 'bill', category: '', cost: 1800, payer: 'Mara' })
    expect(out.entries[1]).toMatchObject({ kind: 'bill', category: '', cost: 1400, payer: 'Mara' })
  })
})

describe('parseSplitwiseCsv — payments and unclear entries', () => {
  it('reads Payment with one positive and one negative so the positive person is the payer', () => {
    // Brief example: Bob paid Alice,Payment,10 with Alice -10, Bob 10 is Bob giving Alice 10.
    const out = parseSplitwiseCsv(csv('2026-03-05,Bob paid Alice,Payment,10.00,EUR,-10.00,10.00,0.00'), 'EUR')
    expect(out.entries).toHaveLength(1)
    expect(out.entries[0]).toMatchObject({
      kind: 'payment',
      day: '2026-03-05',
      title: 'Bob paid Alice',
      cost: 1000,
      payer: 'Theo',
      receiver: 'Mara',
    })
  })

  it('matches Payment category case-insensitively with padding, but not substrings like Bill Payment', () => {
    const out = parseSplitwiseCsv(
      csv(
        '2026-03-05,Settle,  pAyMeNt  ,5.50,EUR,5.50,-5.50,0',
        '2026-03-06,Utilities,Bill Payment,60.00,EUR,30.00,-30.00,0'
      ),
      'EUR'
    )
    expect(out.entries[0]).toMatchObject({ kind: 'payment', payer: 'Mara', receiver: 'Theo', cost: 550 })
    expect(out.entries[1]).toMatchObject({ kind: 'bill', category: 'Bill Payment', cost: 6000 })
  })

  it('marks multi-owed bills, nobody-owed bills, and messy Payments as unclear with net in cents', () => {
    const out = parseSplitwiseCsv(
      csv(
        '2026-03-05,Shared cab,Transit,30.00,EUR,10.00,10.00,-20.00',
        '2026-03-06,Personal,General,12.00,EUR,0.00,0.00,0.00',
        '2026-03-07,Batch,Payment,30.00,EUR,10.00,10.00,-20.00'
      ),
      'EUR'
    )
    expect(out.entries).toHaveLength(3)
    expect(out.entries[0]).toMatchObject({ kind: 'unclear', cost: 3000, net: { Mara: 1000, Theo: 1000, Nisha: -2000 } })
    expect(out.entries[1]).toMatchObject({ kind: 'unclear', cost: 1200, net: { Mara: 0, Theo: 0, Nisha: 0 } })
    expect(out.entries[2]).toMatchObject({ kind: 'unclear', cost: 3000, net: { Mara: 1000, Theo: 1000, Nisha: -2000 } })
  })

  it('ignores tiny rounding noise around zero when deciding who paid', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Noise,General,10.00,EUR,5.00,-5.00,0.0005'), 'EUR')
    expect(out.entries).toHaveLength(1)
    expect(out.entries[0]).toMatchObject({ kind: 'bill', payer: 'Mara' })
  })

  it('keeps a Payment-only file valid with no problem', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Theo paid Mara,Payment,15.00,EUR,-15.00,15.00,0'), 'EUR')
    expect(out.problem).toBeNull()
    expect(out.entries).toHaveLength(1)
    expect(out.entries[0].kind).toBe('payment')
  })
})

describe('parseSplitwiseCsv — Total balance and unread rows', () => {
  it('captures Total balance in cents, excludes it from entries and unread, and returns null when absent', () => {
    const withTotals = parseSplitwiseCsv(
      csv('2026-03-05,Rent,Home,90.00,EUR,60.00,-30.00,-30.00', ',Total balance,,,,12.50,-10.00,-2.50'),
      'EUR'
    )
    expect(withTotals.entries).toHaveLength(1)
    expect(withTotals.unread).toEqual([])
    expect(withTotals.totals).toEqual({ Mara: 1250, Theo: -1000, Nisha: -250 })

    const withoutTotals = parseSplitwiseCsv(csv('2026-03-05,Rent,Home,90.00,EUR,60.00,-30.00,-30.00'), 'EUR')
    expect(withoutTotals.totals).toBeNull()
  })

  it('lists rows without a readable date, valid positive amount, or readable share in unread with why', () => {
    const out = parseSplitwiseCsv(
      csv(
        '2026-03-05,Good,Food,10.00,EUR,5.00,-5.00,0',
        'not-a-date,BadDate,Food,10.00,EUR,5.00,-5.00,0',
        '2026-03-06,ZeroCost,Food,0,EUR,0,0,0',
        '2026-03-07,NegCost,Food,-5.00,EUR,0,0,0',
        '2026-03-08,TextCost,Food,abc,EUR,0,0,0',
        '2026-03-09,BadShare,Food,10.00,EUR,5.00,oops,-5.00'
      ),
      'EUR'
    )
    expect(out.problem).toBeNull()
    expect(out.entries).toHaveLength(1)
    expect(out.entries[0].title).toBe('Good')
    expect(out.unread).toHaveLength(5)
    for (const item of out.unread) {
      expect(typeof item === 'string' ? item : JSON.stringify(item)).toBeTruthy()
    }
    expect(JSON.stringify(out.unread[0])).toMatch(/date/i)
    expect(JSON.stringify(out.unread[1])).toMatch(/amount|cost/i)
    expect(JSON.stringify(out.unread[2])).toMatch(/amount|cost/i)
    expect(JSON.stringify(out.unread[3])).toMatch(/amount|cost/i)
    expect(JSON.stringify(out.unread[4])).toMatch(/Theo|share|number|amount/i)
  })
})
