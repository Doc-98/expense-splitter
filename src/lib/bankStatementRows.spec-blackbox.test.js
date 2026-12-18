// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildTransactionsFromColumns, detectColumns } from './bankStatementRows'

const COLUMNS = detectColumns(['Date', 'Description', 'Amount'])

function parseDates(dateCells) {
  const rows = dateCells.map((d, i) => [d, `Item ${i + 1}`, '-10.00'])
  return buildTransactionsFromColumns(rows, COLUMNS)
}

function isoDates(result) {
  return result.transactions.map((t) => new Date(t.date).toISOString())
}

describe('bankStatementRows — date parsing (black-box)', () => {
  it('parses Italian DD/MM/YYYY dates when a row has day > 12', () => {
    const res = parseDates(['15/03/2026', '04/05/2026', '28/02/2026'])

    expect(isoDates(res)).toEqual([
      '2026-03-15T00:00:00.000Z',
      '2026-05-04T00:00:00.000Z',
      '2026-02-28T00:00:00.000Z',
    ])
  })

  it('defaults all-ambiguous slash dates (both parts <= 12) to DD/MM', () => {
    const res = parseDates(['05/03/2026', '01/02/2026', '12/11/2026'])

    expect(isoDates(res)).toEqual([
      '2026-03-05T00:00:00.000Z',
      '2026-02-01T00:00:00.000Z',
      '2026-11-12T00:00:00.000Z',
    ])
  })

  it('detects MM/DD column-wide when any row (even the last) has second part > 12 and no row has first part > 12', () => {
    const res = parseDates(['03/05/2026', '04/12/2026', '03/25/2026'])

    expect(isoDates(res)).toEqual([
      '2026-03-05T00:00:00.000Z',
      '2026-04-12T00:00:00.000Z',
      '2026-03-25T00:00:00.000Z',
    ])
  })

  it('supports dot-separated (DD.MM.YYYY) and dash-separated (DD-MM-YYYY) dates', () => {
    const dots = parseDates(['15.03.2026', '04.05.2026'])
    expect(isoDates(dots)).toEqual([
      '2026-03-15T00:00:00.000Z',
      '2026-05-04T00:00:00.000Z',
    ])

    const ambiguousDots = parseDates(['05.03.2026', '06.07.2026'])
    expect(isoDates(ambiguousDots)).toEqual([
      '2026-03-05T00:00:00.000Z',
      '2026-07-06T00:00:00.000Z',
    ])

    const dashes = parseDates(['15-03-2026', '04-05-2026'])
    expect(isoDates(dashes)).toEqual([
      '2026-03-15T00:00:00.000Z',
      '2026-05-04T00:00:00.000Z',
    ])
  })

  it('supports single-digit day/month and 2-digit years', () => {
    const res = parseDates(['5/3/2026', '15/3/26', '1/12/26'])

    expect(isoDates(res)).toEqual([
      '2026-03-05T00:00:00.000Z',
      '2026-03-15T00:00:00.000Z',
      '2026-12-01T00:00:00.000Z',
    ])
  })

  it('parses ISO YYYY-MM-DD and full ISO timestamps accurately', () => {
    const res = parseDates([
      '2026-03-15',
      '2026-01-01',
      '2025-12-31',
      '2026-03-15T14:30:00Z',
      '2026-03-15T14:30:00+02:00',
    ])

    expect(isoDates(res)).toEqual([
      '2026-03-15T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
      '2025-12-31T00:00:00.000Z',
      '2026-03-15T14:30:00.000Z',
      '2026-03-15T12:30:00.000Z',
    ])
  })

  it('handles XLSX Date instances and skips invalid Date instances', () => {
    const res = parseDates([
      new Date(Date.UTC(2026, 2, 15)),
      new Date(Date.UTC(2026, 11, 31)),
      new Date('invalid-date'),
    ])

    expect(res.transactions).toHaveLength(2)
    expect(isoDates(res)).toEqual([
      '2026-03-15T00:00:00.000Z',
      '2026-12-31T00:00:00.000Z',
    ])
  })

  it('rejects impossible calendar dates instead of silently rolling over', () => {
    const res = parseDates([
      '31/02/2026', // Feb 31 — must NOT become Mar 3
      '29/02/2025', // non-leap year — must NOT become Mar 1
      '29/02/1900', // century non-leap year
      '31/04/2026', // Apr 31 — must NOT become May 1
      '00/03/2026', // day 0
      '15/00/2026', // month 0
      '15/13/2026', // month 13
      '32/01/2026', // day 32
      '2026-02-31', // ISO Feb 31
      '2025-02-29', // ISO non-leap Feb 29
      '2026-13-01', // ISO month 13
      'not-a-date',
      '',
      // Valid anchor rows that MUST survive:
      '29/02/2024', // valid leap year
      '29/02/2000', // valid 400-year leap year
      '15/03/2026',
    ])

    expect(isoDates(res)).toEqual([
      '2024-02-29T00:00:00.000Z',
      '2000-02-29T00:00:00.000Z',
      '2026-03-15T00:00:00.000Z',
    ])
  })

  it('handles month/year boundary dates and skips blank separator rows during column scan', () => {
    const res = parseDates(['', '31/12/2025', '01/01/2026', '05/01/2026', '   '])

    expect(isoDates(res)).toEqual([
      '2025-12-31T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
      '2026-01-05T00:00:00.000Z',
    ])
  })
})
