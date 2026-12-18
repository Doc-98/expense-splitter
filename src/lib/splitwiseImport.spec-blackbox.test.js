import { describe, expect, it } from 'vitest'
import { parseSplitwiseCsv } from './splitwiseImport'

describe('parseSplitwiseCsv — short rows and category handling (black-box)', () => {
  it('imports a row ending before a trailing Category column as an expense with empty category', () => {
    const csv = [
      'Date,Description,Cost,Currency,Mara,Theo,Category',
      '2025-03-01,Corner Market,50.00,USD,25.00,-25.00',
    ].join('\n')

    const result = parseSplitwiseCsv(csv)

    expect(result.peopleNames).toEqual(['Mara', 'Theo'])
    expect(result.transfers).toEqual([])
    expect(result.needsReview).toEqual([])
    expect(result.expenses).toHaveLength(1)
    expect(result.expenses[0]).toMatchObject({
      description: 'Corner Market',
      category: '',
      cost: 50,
      payerName: 'Mara',
      shares: { Mara: 25, Theo: 25 },
    })
  })

  it('treats a short row ending before Category identically to a row with an empty Category cell', () => {
    const csv = [
      'Date,Description,Cost,Currency,Mara,Theo,Category',
      '2025-03-01,Short Row Dinner,40.00,USD,20.00,-20.00',
      '2025-03-01,Empty Category Dinner,40.00,USD,20.00,-20.00,',
    ].join('\n')

    const result = parseSplitwiseCsv(csv)

    expect(result.expenses).toHaveLength(2)
    expect(result.expenses[0].category).toBe('')
    expect(result.expenses[1].category).toBe('')
    expect(result.expenses[0].cost).toBe(result.expenses[1].cost)
    expect(result.expenses[0].payerName).toBe(result.expenses[1].payerName)
    expect(result.expenses[0].shares).toEqual(result.expenses[1].shares)
  })

  it('does not throw when a short row ends multiple cells before a trailing Category column', () => {
    const csv = [
      'Date,Description,Cost,Currency,Mara,Theo,Nisha,Category',
      '2025-03-05,Stationery,30.00,USD,15.00,-15.00',
    ].join('\n')

    const result = parseSplitwiseCsv(csv)

    expect(result.expenses).toHaveLength(1)
    expect(result.expenses[0].category).toBe('')
    expect(result.expenses[0].description).toBe('Stationery')
  })

  it('never treats a short row as a Splitwise Payment transfer even if its description and balances look like one', () => {
    const csv = [
      'Date,Description,Cost,Currency,Mara,Theo,Category',
      '2025-03-02,Mara paid Theo,30.00,USD,30.00,-30.00',
      '2025-03-03,Payment,15.00,USD,15.00,-15.00',
    ].join('\n')

    const result = parseSplitwiseCsv(csv)

    expect(result.transfers).toEqual([])
    expect(result.expenses).toHaveLength(2)
    expect(result.expenses[0]).toMatchObject({
      description: 'Mara paid Theo',
      category: '',
      cost: 30,
    })
    expect(result.expenses[1]).toMatchObject({
      description: 'Payment',
      category: '',
      cost: 15,
    })
  })

  it('still treats full-length Payment rows (any case) as transfers in both standard and trailing Category layouts', () => {
    const standardCsv = [
      'Date,Description,Category,Cost,Currency,Mara,Theo',
      '2025-03-01,Mara paid Theo,Payment,25.00,USD,25.00,-25.00',
      '2025-03-02,Theo paid Mara,payment,10.00,USD,-10.00,10.00',
      '2025-03-03,Mara paid Theo,PAYMENT,5.00,USD,5.00,-5.00',
    ].join('\n')

    const standard = parseSplitwiseCsv(standardCsv)
    expect(standard.expenses).toEqual([])
    expect(standard.transfers).toHaveLength(3)
    expect(standard.transfers[0]).toMatchObject({ payerName: 'Mara', receiverName: 'Theo', amount: 25 })
    expect(standard.transfers[1]).toMatchObject({ payerName: 'Theo', receiverName: 'Mara', amount: 10 })
    expect(standard.transfers[2]).toMatchObject({ payerName: 'Mara', receiverName: 'Theo', amount: 5 })

    const trailingCsv = [
      'Date,Description,Cost,Currency,Mara,Theo,Category',
      '2025-03-04,Mara paid Theo,18.50,USD,18.50,-18.50,PaYmEnT',
      '2025-03-05,Theo paid Mara,7.25,USD,-7.25,7.25,  Payment  ',
    ].join('\n')

    const trailing = parseSplitwiseCsv(trailingCsv)
    expect(trailing.expenses).toEqual([])
    expect(trailing.transfers).toHaveLength(2)
    expect(trailing.transfers[0]).toMatchObject({ payerName: 'Mara', receiverName: 'Theo', amount: 18.5 })
    expect(trailing.transfers[1]).toMatchObject({ payerName: 'Theo', receiverName: 'Mara', amount: 7.25 })
  })

  it('does not treat categories that merely contain the word Payment as transfers', () => {
    const csv = [
      'Date,Description,Category,Cost,Currency,Mara,Theo',
      '2025-03-01,Utility invoice,Bill Payment,60.00,USD,30.00,-30.00',
      '2025-03-02,Monthly rent,Rent payment,100.00,USD,50.00,-50.00',
    ].join('\n')

    const result = parseSplitwiseCsv(csv)

    expect(result.transfers).toEqual([])
    expect(result.expenses).toHaveLength(2)
    expect(result.expenses[0].category).toBe('Bill Payment')
    expect(result.expenses[1].category).toBe('Rent payment')
  })

  it('still parses a file with no Category column at all and gives every expense category ""', () => {
    const csv = [
      'Date,Description,Cost,Currency,Mara,Theo',
      '2025-03-01,Bakery,16.00,USD,8.00,-8.00',
      '2025-03-02,Mara paid Theo,20.00,USD,20.00,-20.00',
    ].join('\n')

    const result = parseSplitwiseCsv(csv)

    expect(result.transfers).toEqual([])
    expect(result.expenses).toHaveLength(2)
    expect(result.expenses[0]).toMatchObject({ description: 'Bakery', category: '', cost: 16 })
    expect(result.expenses[1]).toMatchObject({ description: 'Mara paid Theo', category: '', cost: 20 })
  })

  it('counts a Category cell containing only whitespace as ""', () => {
    const csv = [
      'Date,Description,Category,Cost,Currency,Mara,Theo',
      '2025-03-01,Espresso,   ,8.00,USD,4.00,-4.00',
      '2025-03-02,Croissant," \t ",6.00,USD,3.00,-3.00',
    ].join('\n')

    const result = parseSplitwiseCsv(csv)

    expect(result.expenses).toHaveLength(2)
    expect(result.expenses[0].category).toBe('')
    expect(result.expenses[1].category).toBe('')

    const trailingWhitespaceCsv = [
      'Date,Description,Cost,Currency,Mara,Theo,Category',
      '2025-03-03,Sandwich,12.00,USD,6.00,-6.00,   \t  ',
    ].join('\n')

    const trailingResult = parseSplitwiseCsv(trailingWhitespaceCsv)
    expect(trailingResult.expenses).toHaveLength(1)
    expect(trailingResult.expenses[0].category).toBe('')
  })

  it('handles a short row that lands in needsReview without throwing', () => {
    const csv = [
      'Date,Description,Cost,Currency,Mara,Theo,Nisha,Category',
      // Two positive net balances (multi-payer) -> ambiguous -> needsReview, and missing Category cell
      '2025-03-06,Shared cab,30.00,USD,10.00,10.00,-20.00',
    ].join('\n')

    const result = parseSplitwiseCsv(csv)

    expect(result.expenses).toEqual([])
    expect(result.transfers).toEqual([])
    expect(result.needsReview).toHaveLength(1)
    expect(result.needsReview[0]).toMatchObject({
      description: 'Shared cab',
      category: '',
      cost: 30,
    })
  })

  it('parses a mixed file with full-length rows, short rows, Payment transfers, and a short Total balance row', () => {
    const csv = [
      'Date,Description,Cost,Currency,Mara,Theo,Category',
      '2025-03-01,Supermarket,60.00,USD,30.00,-30.00,Groceries',
      '2025-03-02,Corner Cafe,14.00,USD,7.00,-7.00',
      '2025-03-03,Lunch,20.00,USD,-10.00,10.00,   ',
      '2025-03-04,Theo paid Mara,27.00,USD,-27.00,27.00,Payment',
      '2025-03-05,Total balance,0.00,USD,0.00,0.00',
    ].join('\n')

    const result = parseSplitwiseCsv(csv)

    expect(result.expenses).toHaveLength(3)
    expect(result.expenses.map((e) => [e.description, e.category])).toEqual([
      ['Supermarket', 'Groceries'],
      ['Corner Cafe', ''],
      ['Lunch', ''],
    ])
    expect(result.transfers).toHaveLength(1)
    expect(result.transfers[0]).toMatchObject({ payerName: 'Theo', receiverName: 'Mara', amount: 27 })
    expect(result.finalBalances).toEqual({ Mara: 0, Theo: 0 })
  })

  it('handles short rows with CRLF line endings and odd-cent 3-way splits', () => {
    const csv = [
      'Date,Description,Cost,Currency,Mara,Theo,Nisha,Category',
      '2025-03-07,Pizza,10.00,USD,6.67,-3.33,-3.34',
      '',
    ].join('\r\n')

    const result = parseSplitwiseCsv(csv)

    expect(result.expenses).toHaveLength(1)
    expect(result.expenses[0]).toMatchObject({
      description: 'Pizza',
      category: '',
      cost: 10,
      payerName: 'Mara',
      shares: { Mara: 3.33, Theo: 3.33, Nisha: 3.34 },
    })
  })
})
