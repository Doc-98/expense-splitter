// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { parseSplitwiseCsv, checkImportBalances } from './splitwiseImport'

const HEADER = 'Date,Description,Category,Cost,Currency,Alice,Bob,Carol'
const csv = (...rows) => [HEADER, ...rows].join('\n')

describe('parseSplitwiseCsv - file level', () => {
  it('warns on an empty file or header-only file', () => {
    expect(parseSplitwiseCsv('').warnings).toEqual(['That file looks empty.'])
    expect(parseSplitwiseCsv(HEADER).expenses).toEqual([])
    expect(parseSplitwiseCsv(HEADER).warnings).toEqual(['That file looks empty.'])
  })

  it('rejects a file without the Date/Description/Cost columns', () => {
    const out = parseSplitwiseCsv('Foo,Bar\n1,2')
    expect(out.warnings[0]).toMatch(/doesn't look like a Splitwise export/)
    expect(out.expenses).toEqual([])
  })

  it('treats every unknown non-empty column as a person and matches headers case-insensitively', () => {
    const out = parseSplitwiseCsv('DATE,description,CATEGORY,Cost,CURRENCY, Alice ,Bob,\n2026-03-05,X,G,10,EUR,5,-5,')
    expect(out.peopleNames).toEqual(['Alice', 'Bob'])
  })
})

describe('parseSplitwiseCsv - expenses', () => {
  it('reconstructs payer and shares from net balances', () => {
    // Alice paid 30, owes 10 of it herself: nets +20; Bob -10; Carol -10.
    const out = parseSplitwiseCsv(csv('2026-03-05,Dinner,Dining out,30.00,EUR,20.00,-10.00,-10.00'))
    expect(out.expenses).toEqual([
      {
        date: '2026-03-05T00:00:00.000Z',
        description: 'Dinner',
        category: 'Dining out',
        cost: 30,
        payerName: 'Alice',
        shares: { Alice: 10, Bob: 10, Carol: 10 },
      },
    ])
    expect(out.needsReview).toEqual([])
    expect(out.warnings).toEqual([])
  })

  it('omits the payer from shares when they consumed nothing', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Lent,General,20,EUR,20,-20,0'))
    expect(out.expenses[0].shares).toEqual({ Bob: 20 })
  })

  it('handles quoted descriptions with commas, escaped quotes and newlines', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,"Pizza, ""Da Mario""\nlate",General,10,EUR,5,-5,0'))
    expect(out.expenses[0].description).toBe('Pizza, "Da Mario"\nlate')
    expect(out.expenses[0].shares).toEqual({ Alice: 5, Bob: 5 })
  })

  it('handles CRLF line endings', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,A,General,10,EUR,5,-5,0', '2026-03-06,B,General,4,EUR,-2,2,0').replace(/\n/g, '\r\n'))
    expect(out.expenses.map((e) => e.description)).toEqual(['A', 'B'])
    expect(out.expenses[1].payerName).toBe('Bob')
  })

  it('treats blank person cells as zero', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,X,General,10,EUR,5,-5,'))
    expect(out.expenses).toHaveLength(1)
    expect(out.expenses[0].shares).toEqual({ Alice: 5, Bob: 5 })
  })

  it('stores a null date for an unparseable date', () => {
    const out = parseSplitwiseCsv(csv('not a date,X,General,10,EUR,5,-5,0'))
    expect(out.expenses[0].date).toBeNull()
  })

  it('skips rows with no description', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,,General,10,EUR,5,-5,0'))
    expect(out.expenses).toEqual([])
    expect(out.warnings).toEqual([])
  })

  it('skips and warns on a zero, negative or non-numeric cost', () => {
    const out = parseSplitwiseCsv(
      csv('2026-03-05,Zero,General,0,EUR,0,0,0', '2026-03-05,Neg,General,-5,EUR,0,0,0', '2026-03-05,Text,General,abc,EUR,0,0,0')
    )
    expect(out.expenses).toEqual([])
    expect(out.warnings).toEqual([
      'Skipped "Zero" — couldn\'t read a valid cost.',
      'Skipped "Neg" — couldn\'t read a valid cost.',
      'Skipped "Text" — couldn\'t read a valid cost.',
    ])
  })

  it('skips and warns on a non-numeric person cell', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Odd,General,10,EUR,5,oops,-5'))
    expect(out.expenses).toEqual([])
    expect(out.warnings).toEqual(['Skipped "Odd" — couldn\'t read Bob\'s share.'])
  })

  it('warns once when currencies are mixed', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,A,General,10,EUR,5,-5,0', '2026-03-06,B,General,10,USD,5,-5,0', '2026-03-07,C,General,10,EUR,5,-5,0'))
    expect(out.warnings).toHaveLength(1)
    expect(out.warnings[0]).toContain('mixes currencies (EUR, USD)')
  })

  it('does not warn for a single currency', () => {
    expect(parseSplitwiseCsv(csv('2026-03-05,A,General,10,EUR,5,-5,0')).warnings).toEqual([])
  })
})

describe('parseSplitwiseCsv - short rows and categories', () => {
  // Category last, so a row can carry a cost and shares yet stop before it.
  const TRAILING = 'Date,Description,Cost,Currency,Mara,Theo,Category'
  const trailing = (...rows) => [TRAILING, ...rows].join('\n')

  it('treats a row cut short before Category exactly like an empty Category cell', () => {
    const out = parseSplitwiseCsv(trailing('2025-03-01,Short,40,USD,20,-20', '2025-03-01,Empty,40,USD,20,-20,'))
    expect(out.expenses).toHaveLength(2)
    expect(out.expenses.map((e) => e.category)).toEqual(['', ''])
    expect(out.expenses[0].shares).toEqual({ Mara: 20, Theo: 20 })
    expect(out.expenses[0].shares).toEqual(out.expenses[1].shares)
    expect(out.expenses[0].payerName).toBe(out.expenses[1].payerName)
  })

  it('handles a row ending several cells before Category, and one that lands in review', () => {
    const csv = [
      'Date,Description,Cost,Currency,Mara,Theo,Nisha,Category',
      '2025-03-05,Stationery,30,USD,15,-15',
      '2025-03-06,Shared cab,30,USD,10,10,-20',
    ].join('\n')
    const out = parseSplitwiseCsv(csv)
    expect(out.expenses).toHaveLength(1)
    expect(out.expenses[0]).toMatchObject({ description: 'Stationery', category: '' })
    expect(out.needsReview).toEqual([expect.objectContaining({ description: 'Shared cab', category: '', cost: 30 })])
  })

  it('never reads a short row as a Payment transfer, whatever its description', () => {
    const out = parseSplitwiseCsv(trailing('2025-03-02,Mara paid Theo,30,USD,30,-30', '2025-03-03,Payment,15,USD,15,-15'))
    expect(out.transfers).toEqual([])
    expect(out.expenses.map((e) => [e.description, e.category])).toEqual([
      ['Mara paid Theo', ''],
      ['Payment', ''],
    ])
  })

  it('still reads a full-length Payment row in a trailing Category column, any case and padding', () => {
    const out = parseSplitwiseCsv(trailing('2025-03-04,A,18.50,USD,18.50,-18.50,PaYmEnT', '2025-03-05,B,7.25,USD,-7.25,7.25,  Payment  '))
    expect(out.expenses).toEqual([])
    expect(out.transfers).toEqual([
      expect.objectContaining({ payerName: 'Mara', receiverName: 'Theo', amount: 18.5 }),
      expect.objectContaining({ payerName: 'Theo', receiverName: 'Mara', amount: 7.25 }),
    ])
  })

  it('does not treat a category that merely contains "payment" as a transfer', () => {
    const out = parseSplitwiseCsv(csv('2025-03-01,Utilities,Bill Payment,60,USD,30,-30,0', '2025-03-02,Rent,Rent payment,100,USD,50,-50,0'))
    expect(out.transfers).toEqual([])
    expect(out.expenses.map((e) => e.category)).toEqual(['Bill Payment', 'Rent payment'])
  })

  it('gives every expense an empty category when the file has no Category column', () => {
    const out = parseSplitwiseCsv('Date,Description,Cost,Currency,Mara,Theo\n2025-03-01,Bakery,16,USD,8,-8')
    expect(out.expenses).toEqual([expect.objectContaining({ description: 'Bakery', category: '', cost: 16 })])
  })

  it('treats a whitespace-only Category cell as empty, wherever the column sits', () => {
    expect(parseSplitwiseCsv(csv('2025-03-01,Espresso," \t ",8,USD,4,-4,0')).expenses[0].category).toBe('')
    expect(parseSplitwiseCsv(trailing('2025-03-03,Sandwich,12,USD,6,-6,   \t  ')).expenses[0].category).toBe('')
  })

  it('reads a mixed file of full rows, short rows, a transfer and a short Total balance row', () => {
    const out = parseSplitwiseCsv(
      trailing(
        '2025-03-01,Supermarket,60,USD,30,-30,Groceries',
        '2025-03-02,Corner Cafe,14,USD,7,-7',
        '2025-03-04,Theo paid Mara,27,USD,-27,27,Payment',
        '2025-03-05,Total balance,0,USD,0,0'
      )
    )
    expect(out.expenses.map((e) => [e.description, e.category])).toEqual([
      ['Supermarket', 'Groceries'],
      ['Corner Cafe', ''],
    ])
    expect(out.transfers).toEqual([expect.objectContaining({ payerName: 'Theo', receiverName: 'Mara', amount: 27 })])
    expect(out.finalBalances).toEqual({ Mara: 0, Theo: 0 })
  })
})

describe('parseSplitwiseCsv - review, transfers and totals', () => {
  it('sends expenses with no positive net to review', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Personal,General,10,EUR,0,0,0'))
    expect(out.expenses).toEqual([])
    expect(out.needsReview).toHaveLength(1)
    expect(out.needsReview[0]).toMatchObject({ description: 'Personal', cost: 10, netByPerson: { Alice: 0, Bob: 0, Carol: 0 } })
  })

  it('sends multi-payer expenses to review', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Split bill,General,30,EUR,10,10,-20'))
    expect(out.expenses).toEqual([])
    expect(out.needsReview).toHaveLength(1)
  })

  it('ignores net balances within the 0.001 noise threshold', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Noise,General,10,EUR,5,-5,0.0005'))
    expect(out.expenses).toHaveLength(1)
    expect(out.expenses[0].payerName).toBe('Alice')
  })

  it('recognises a clean two-party Payment as a transfer', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Bob paid Alice,Payment,25,EUR,25,-25,0'))
    expect(out.expenses).toEqual([])
    expect(out.transfers).toEqual([
      { date: '2026-03-05T00:00:00.000Z', description: 'Bob paid Alice', payerName: 'Alice', receiverName: 'Bob', amount: 25 },
    ])
  })

  it('matches the Payment category case-insensitively', () => {
    expect(parseSplitwiseCsv(csv('2026-03-05,P,payment,5,EUR,5,-5,0')).transfers).toHaveLength(1)
  })

  it('does not treat a messy Payment row as a transfer', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,Batch,Payment,30,EUR,10,10,-20'))
    expect(out.transfers).toEqual([])
    expect(out.needsReview).toHaveLength(1)
  })

  it('captures the Total balance row as finalBalances and does not warn about its cost', () => {
    const out = parseSplitwiseCsv(csv('2026-03-05,A,General,10,EUR,5,-5,0', ',Total balance,,,,12.5,-10,-2.5'))
    expect(out.finalBalances).toEqual({ Alice: 12.5, Bob: -10, Carol: -2.5 })
    expect(out.expenses).toHaveLength(1)
    expect(out.warnings).toEqual([])
  })
})

describe('checkImportBalances', () => {
  const bills = [{ id: 'b1', paid_by: 'm-alice' }]
  const items = [{ id: 'i1', bill_id: 'b1', total_price: 30 }]
  const itemShares = [
    { item_id: 'i1', user_id: 'm-alice', shares: 10 },
    { item_id: 'i1', user_id: 'm-bob', shares: 10 },
    { item_id: 'i1', user_id: 'm-carol', shares: 10 },
  ]
  const nameToId = { Alice: 'm-alice', Bob: 'm-bob', Carol: 'm-carol' }

  it('reports a match when balances agree', () => {
    const out = checkImportBalances({ bills, items, itemShares, finalBalances: { Alice: 20, Bob: -10, Carol: -10 }, nameToId })
    expect(out.allMatch).toBe(true)
    expect(out.rows.map((r) => [r.name, r.expected, r.actual, r.matches])).toEqual([
      ['Alice', 20, 20, true],
      ['Bob', -10, -10, true],
      ['Carol', -10, -10, true],
    ])
  })

  it('flags mismatches beyond the tolerance and accepts those within it', () => {
    const within = checkImportBalances({ bills, items, itemShares, finalBalances: { Alice: 20.04 }, nameToId })
    expect(within.allMatch).toBe(true)
    const beyond = checkImportBalances({ bills, items, itemShares, finalBalances: { Alice: 20.06 }, nameToId })
    expect(beyond.allMatch).toBe(false)
    expect(beyond.rows[0].matches).toBe(false)
    const custom = checkImportBalances({ bills, items, itemShares, finalBalances: { Alice: 21 }, nameToId }, 2)
    expect(custom.allMatch).toBe(true)
  })

  it('includes payments in the computed balance', () => {
    const payments = [{ from_user: 'm-bob', to_user: 'm-alice', amount: 10 }]
    const out = checkImportBalances({ bills, items, itemShares, payments, finalBalances: { Alice: 10, Bob: 0 }, nameToId })
    expect(out.allMatch).toBe(true)
  })

  it('treats an unresolved name as an actual balance of 0', () => {
    const out = checkImportBalances({ bills, items, itemShares, finalBalances: { Dave: 5, Eve: 0 }, nameToId })
    expect(out.rows.map((r) => r.matches)).toEqual([false, true])
    expect(out.allMatch).toBe(false)
  })

  it('is vacuously true with no final balances', () => {
    expect(checkImportBalances({ bills: [], items: [], itemShares: [], finalBalances: {}, nameToId: {} })).toEqual({ rows: [], allMatch: true })
  })
})
