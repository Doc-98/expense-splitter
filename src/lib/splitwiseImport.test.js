// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { parseSplitwiseCsv as parse } from './splitwiseImport'

const HEADER = 'Date,Description,Category,Cost,Currency,Alice,Bob,Carol'
const csv = (...rows) => [HEADER, ...rows].join('\n')
const parseSplitwiseCsv = (text) => parse(text, 'EUR')
const entriesOf = (...rows) => parseSplitwiseCsv(csv(...rows)).entries
const titles = (entries) => entries.map((e) => [e.kind, e.title])

describe('the file', () => {
  it('says when it is empty, or has only a header', () => {
    expect(parseSplitwiseCsv('').problem).toBe('That file looks empty.')
    expect(parseSplitwiseCsv(HEADER).problem).toBe('That file looks empty.')
  })

  it('says when it is not a Splitwise export', () => {
    const out = parseSplitwiseCsv('Foo,Bar\n1,2')
    expect(out.problem).toMatch(/doesn't look like a Splitwise export/)
    expect(out.entries).toEqual([])
  })

  it('reads headers in any case, and every other named column as a person', () => {
    const out = parseSplitwiseCsv('\uFEFFDATE,description,CATEGORY,Cost,CURRENCY, Alice ,Bob,\r\n2026-03-05,X,G,10,EUR,5,-5,')
    expect(out.people).toEqual(['Alice', 'Bob'])
    expect(out.problem).toBeNull()
  })

  it('leaves out people who are on nothing in it', () => {
    expect(parseSplitwiseCsv(csv('2026-03-05,X,General,10,EUR,5,-5,0')).people).toEqual(['Alice', 'Bob'])
  })

  it('keeps everybody when nobody is on anything, so a bill can still be somebody’s', () => {
    expect(parseSplitwiseCsv(csv('2026-03-05,Haircut,General,10,EUR,0,0,0')).people).toEqual(['Alice', 'Bob', 'Carol'])
  })

  it('leaves out what is in another currency, and says how much that is', () => {
    const out = parseSplitwiseCsv(
      csv('2026-03-05,A,General,10,EUR,5,-5,0', '2026-03-06,B,General,10,usd,5,-5,0', '2026-03-07,C,General,10,,5,-5,0', ',Total balance,,,EUR,10,-10,0', ',Total balance,,,USD,5,-5,0')
    )
    expect(out.entries.map((e) => e.title)).toEqual(['A', 'C'])
    expect(out.elsewhere).toEqual({ USD: 1 })
    expect(out.totals).toEqual({ Alice: 1000, Bob: -1000 })
  })

  it('says when everything is in another currency', () => {
    const out = parse(csv('2026-03-05,A,General,10,EUR,5,-5,0', ',Total balance,,,EUR,5,-5,0'), 'GBP')
    expect(out.problem).toBe('Everything in this file is in EUR, and this group counts in GBP.')
    expect(out.entries).toEqual([])
    expect(out.elsewhere).toEqual({ EUR: 1 })
  })

  it('reads the last row as everybody’s balance, whatever its cost', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,A,General,10,EUR,5,-5,0', '', '2026-12-31,Total balance, , ,EUR,12.5,-10,-2.5'))
    expect(out.totals).toEqual({ Alice: 1250, Bob: -1000, Carol: -250 })
    expect(out.entries).toHaveLength(1)
    expect(out.unread).toEqual([])
  })

  it('has no balances without that row', () => {
    expect(parseSplitwiseCsv(csv('2026-03-05,A,General,10,EUR,5,-5,0')).totals).toBeNull()
  })

  it('skips a row without a name, and says which others it could not read', () => {
    const out = parseSplitwiseCsv(
      csv(
        '2026-03-05,,General,10,EUR,5,-5,0',
        '2026-03-05,Zero,General,0,EUR,0,0,0',
        '2026-03-05,Minus,General,-5,EUR,0,0,0',
        '2026-03-05,Text,General,abc,EUR,0,0,0',
        '2026-03-05,Odd,General,10,EUR,5,oops,-5',
        'someday,Late,General,10,EUR,5,-5,0',
        '2026-02-30,Never,General,10,EUR,5,-5,0',
        '12,Number,General,10,EUR,5,-5,0',
        '2026-03-05,Missing,General,30,EUR,20,-10,0',
        '2026-03-05,Too much,General,10,EUR,20,-20,0'
      )
    )
    expect(out.entries).toEqual([])
    expect(out.unread).toEqual([
      '“Zero” has no amount.',
      '“Minus” has no amount.',
      '“Text” has no amount.',
      "Bob's part of “Odd” isn't a number.",
      '“Late” has no date that can be read.',
      '“Never” has no date that can be read.',
      '“Number” has no date that can be read.',
      "The amounts of “Missing” don't add up.",
      "The amounts of “Too much” don't add up.",
    ])
  })

  it('reads a date that a spreadsheet has rewritten, and forgives a cent of rounding', () => {
    const [first, second] = entriesOf('"Mar 5, 2026",Milk,General,10,EUR,5,-5,0', '2026-03-05T10:00:00Z,Oil,General,10,EUR,6.67,-3.33,-3.33')
    expect([first.day, second.day]).toEqual(['2026-03-05', '2026-03-05'])
    expect(second.shares).toEqual({ Alice: 334, Bob: 333, Carol: 333 })
  })
})

describe('a bill', () => {
  it('has whoever is owed as its payer, and everybody’s share', () => {
    const [bill] = entriesOf('2026-03-05,Dinner,Dining out,30.00,EUR,20.00,-10.00,-10.00')
    expect(bill).toMatchObject({
      kind: 'bill',
      day: '2026-03-05',
      title: 'Dinner',
      category: 'Dining out',
      cost: 3000,
      net: { Alice: 2000, Bob: -1000, Carol: -1000 },
      payer: 'Alice',
      shares: { Alice: 1000, Bob: 1000, Carol: 1000 },
    })
  })

  it('leaves the payer out of it when they only paid', () => {
    expect(entriesOf('2026-03-05,Lent,General,20,EUR,20,-20,0')[0].shares).toEqual({ Bob: 2000 })
  })

  it('always adds up to its cost, odd cents included', () => {
    const [bill] = entriesOf('2026-03-04,Honey,General,4.99,EUR,-1.66,-1.67,3.33')
    expect(bill.shares).toEqual({ Alice: 166, Bob: 167, Carol: 166 })
  })

  it('reads names with commas, quotes and line breaks', () => {
    const [bill] = entriesOf('2026-03-05,"Pizza, ""Da Mario""\nlate",General,10,EUR,5,-5,')
    expect(bill.title).toBe('Pizza, "Da Mario"\nlate')
    expect(bill.shares).toEqual({ Alice: 500, Bob: 500 })
  })

  it('ignores a net of less than half a cent', () => {
    expect(entriesOf('2026-03-05,Noise,General,10,EUR,5,-5,0.0005')[0]).toMatchObject({ kind: 'bill', net: { Alice: 500, Bob: -500 } })
  })

  it('may have no category: an empty cell, a short row, or no such column', () => {
    expect(entriesOf('2025-03-01,Espresso," \t ",8,EUR,4,-4,0')[0].category).toBe('')
    const last = parseSplitwiseCsv('Date,Description,Cost,Currency,Mara,Theo,Category\n2025-03-01,Short,40,EUR,20,-20')
    expect(last.entries[0]).toMatchObject({ category: '', shares: { Mara: 2000, Theo: 2000 } })
    expect(parseSplitwiseCsv('Date,Description,Cost,Mara,Theo\n2025-03-01,Bakery,16,8,-8').entries[0]).toMatchObject({ category: '', cost: 1600 })
  })
})

describe('a payment', () => {
  it('goes from whoever is owed to whoever owes', () => {
    expect(entriesOf('2026-03-05,Alice paid Bob,  PaYmEnT ,25,EUR,25,-25,0')[0]).toMatchObject({ kind: 'payment', payer: 'Alice', receiver: 'Bob', cost: 2500 })
  })

  it('is also what Splitwise files under General when somebody settles everything', () => {
    expect(
      titles(
        entriesOf(
          '2026-03-02,Pareggia tutti i bilanci,General,41.15,EUR,41.15,0.00,-41.15',
          '2026-03-03,Settle all balances,General,26.4,EUR,0.00,26.4,-26.4',
          '2026-03-04,Settle all balances,General,18,EUR,9,-9,0',
          '2026-03-05,Money for the tent,General,45,EUR,45,-45,0'
        )
      ).map(([kind]) => kind)
    ).toEqual(['payment', 'payment', 'bill', 'bill'])
  })

  it('is not a bill whose name or category only sounds like one', () => {
    const kinds = titles(entriesOf('2025-03-01,Alice paid Bob,,30,EUR,30,-30,0', '2025-03-01,Utilities,Bill Payment,60,EUR,30,-30,0'))
    expect(kinds.map(([kind]) => kind)).toEqual(['bill', 'bill'])
  })

  it('is a bill when it only covers a part of its cost, so nobody’s balance changes', () => {
    expect(entriesOf('2026-03-05,Alice paid Bob,Payment,25,EUR,10,-10,0')[0]).toMatchObject({ kind: 'bill', payer: 'Alice', shares: { Alice: 1500, Bob: 1000 } })
  })

  it('is unclear between more than two people', () => {
    expect(entriesOf('2026-03-05,Batch,Payment,30,EUR,10,10,-20')[0].kind).toBe('unclear')
  })
})

describe('what the nets do not say', () => {
  it('is who paid, when nobody or several people are owed', () => {
    expect(titles(entriesOf('2026-03-05,Haircut,General,10,EUR,0,0,0', '2026-03-05,Trip,General,30,EUR,10,10,-20'))).toEqual([
      ['unclear', 'Haircut'],
      ['unclear', 'Trip'],
    ])
  })
})

describe('an entry’s key', () => {
  const row = '2026-03-05,Biscuits,General,9.24,EUR,6.16,-3.08,-3.08'
  it('stays the same in a later export, with people renamed or in another order', () => {
    const [before] = entriesOf(row)
    const [after] = parseSplitwiseCsv('Date,Description,Category,Cost,Currency,Zoe,Robert,Al,Carol\n2026-03-05,Biscuits,Food,9.24,EUR,0,-3.08,6.16,-3.08').entries
    expect(after.key).toBe(before.key)
  })

  it('tells two identical rows apart', () => {
    const keys = entriesOf(row, row).map((e) => e.key)
    expect(new Set(keys).size).toBe(2)
  })

  it('changes with the day, the name, the amount or who owes what', () => {
    const keys = entriesOf(row, row.replace('05', '06'), row.replace('Biscuits', 'Gym'), row.replace('9.24', '9.25'), '2026-03-05,Biscuits,General,9.24,EUR,4.62,-4.62,0').map((e) => e.key)
    expect(new Set(keys).size).toBe(5)
  })
})
