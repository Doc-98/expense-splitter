import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { amountOf, averageOf, axisNames, buildSpendingViews, columnsTop, lineTop, niceTop, shortAmount, sliceAt, twinOf } from './spendingViews'

const day = (total, categories = {}) => ({ total, categories })
const euros = (n) => `€${n.toFixed(2)}`
// A Wednesday.
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 1, 18, 12) }))
afterEach(() => vi.useRealTimers())

const DAILY = {
  '2025-12-30': day(40, { food: 40 }),
  '2026-01-05': day(30, { food: 10, fun: 20 }),
  '2026-01-31': day(12, { fun: 12 }),
  '2026-02-02': day(3.33, { food: 3.33 }),
  '2026-02-03': day(3.33, { food: 3.33 }),
  '2026-02-10': day(20, { food: 5, fun: 15 }),
}
const views = (granularity, offset = 0, daily = DAILY) => buildSpendingViews(daily, { granularity, offset })

describe('columns', () => {
  it('cuts a month into days, with those to come marked as ahead', () => {
    const { columns, lastColumn } = views('month')
    expect(columns).toHaveLength(28)
    expect(columns[9]).toMatchObject({ total: 20, categories: { food: 5, fun: 15 }, ahead: false })
    expect(columns[4].total).toBe(0)
    expect(lastColumn).toBe(17)
    expect(columns[18].ahead).toBe(true)
  })
  it('cuts a week into its seven days, Monday first', () => {
    const { columns } = views('week', -1)
    expect(columns.map((c) => c.total)).toEqual([0, 20, 0, 0, 0, 0, 0])
  })
  it('cuts a year into months, adding cents and not rounding errors', () => {
    const { columns } = views('year')
    expect(columns).toHaveLength(12)
    expect(columns.slice(0, 3).map((c) => c.total)).toEqual([42, 26.66, 0])
    expect(columns[1].going).toBe(true)
  })
  it('runs all time from the first month with anything in it to this one', () => {
    expect(views('all').columns.map((c) => c.total)).toEqual([40, 42, 26.66])
    expect(views('all', 0, {}).columns).toHaveLength(1)
  })
})

describe('running total', () => {
  it('goes up to today, from nothing', () => {
    const { line } = views('month')
    expect(line).toHaveLength(19)
    expect(line[0].total).toBe(0)
    expect(line[2].total).toBe(3.33)
    expect(line[3].total).toBe(6.66)
    expect(line.at(-1)).toMatchObject({ total: 26.66, categories: { food: 11.66, fun: 15 } })
  })
  it('goes past today for a bill dated ahead, which the total counts too', () => {
    const { line, columns } = views('month', 0, { ...DAILY, '2026-02-25': day(10, { fun: 10 }) })
    expect(line.at(-1).total).toBe(36.66)
    expect(columns[24]).toMatchObject({ total: 10, ahead: false })
  })
  it('covers the whole of a past period', () => {
    const { line, span } = views('month', -1)
    expect(line).toHaveLength(32)
    expect(line.at(-1).total).toBe(42)
    expect(span).toBe(31)
  })
  it('is compared with the same day before, and has nothing to compare with when that was empty', () => {
    const february = views('month')
    expect(february.span).toBe(31) // January is the longer one
    expect(twinOf(february, 18)).toMatchObject({ date: new Date(2026, 0, 18), total: 30 })
    expect(views('month', -2).before).toBeNull()
    expect(views('all').before).toBeNull()
    expect(twinOf(views('all'), 1)).toBeNull()
  })
  it('stops at the last day of a shorter month before', () => {
    vi.setSystemTime(new Date(2026, 2, 31, 12))
    const march = views('month')
    expect(twinOf(march, 31).date).toEqual(new Date(2026, 1, 28))
  })
  it('compares a year by the date, whichever of the two is a leap year', () => {
    const leap = views('year', 0, { '2027-05-01': day(1), '2028-01-01': day(1) })
    expect(leap.before).toBeNull()
    vi.setSystemTime(new Date(2028, 11, 31, 12))
    const year = views('year', 0, { '2027-05-01': day(1), '2028-01-01': day(1) })
    const index = year.line.findIndex((p, i) => i > 0 && +p.date === +new Date(2028, 3, 9))
    expect(twinOf(year, index).date).toEqual(new Date(2027, 3, 9))
    expect(twinOf(year, year.line.length - 1).date).toEqual(new Date(2027, 11, 31))
    // 29 February with the 28th, the last there was; 1 March with 1 March.
    expect([60, 61].map((n) => twinOf(year, n).date)).toEqual([new Date(2027, 1, 28), new Date(2027, 2, 1)])
    // The grey line is drawn from the same points the dot is read from.
    expect(year.before).toHaveLength(year.days + 1)
    vi.setSystemTime(new Date(2029, 5, 1, 12))
    const after = views('year', 0, { '2028-02-29': day(5), '2029-01-01': day(1) })
    expect([59, 60].map((n) => after.before[n].total)).toEqual([0, 5]) // 28 February, 1 March
  })
})

describe('the average month', () => {
  it('leaves out the one still going, those to come and those before the first bill', () => {
    const daily = { '2025-11-10': day(100, { food: 60 }), '2025-12-01': day(200, { food: 20 }), '2026-01-01': day(30), '2026-02-01': day(999) }
    expect(averageOf(views('all', 0, daily), [])).toBe(110)
    expect(averageOf(views('year', -1, daily), [])).toBe(150)
    expect(averageOf(views('year', -1, daily), ['food'])).toBe(40)
  })
  it('leaves out the months a bill dated ahead reaches into', () => {
    const daily = { '2025-12-01': day(100), '2026-01-01': day(200), '2026-05-01': day(10) }
    expect(views('all', 0, daily).columns).toHaveLength(6)
    expect(averageOf(views('all', 0, daily), [])).toBe(150)
    vi.setSystemTime(new Date(2026, 2, 18, 12))
    const year = { '2026-01-01': day(100), '2026-02-01': day(200), '2026-05-01': day(10) }
    expect(averageOf(views('year', 0, year), [])).toBe(150)
  })
  it('needs two whole months, and has none for days', () => {
    expect(averageOf(views('year'), [])).toBeNull()
    expect(averageOf(views('month'), [])).toBeNull()
  })
  it('has none when more came back than was spent', () => {
    const daily = { '2025-11-10': day(-20, { food: -20 }), '2025-12-01': day(-10, { food: -30, fun: 20 }) }
    expect(averageOf(views('year', -1, daily), [])).toBeNull()
    expect(averageOf(views('year', -1, daily), ['fun'])).toBe(10)
  })
})

it('adds up the picked categories, or everything when none is', () => {
  const point = day(50, { food: 10.1, fun: 20.2 })
  expect(amountOf(point, [])).toBe(50)
  expect(amountOf(point, ['food', 'fun', 'gone'])).toBe(30.3)
})

describe('scales', () => {
  it('ends on a round figure at or above the most spent', () => {
    expect([0, -4, 0.07, 9.5, 10, 74, 101, 1268].map(niceTop)).toEqual([1, 1, 0.08, 10, 10, 80, 150, 1500])
  })
  it('has room for a category that a refund cancels out, and for the period before', () => {
    const daily = { '2026-01-05': day(700), '2026-02-03': day(0, { food: 1200, fun: -1200 }), '2026-02-04': day(50, { food: 10, fun: -10 }) }
    expect(columnsTop(views('month', 0, daily), [])).toBe(1500)
    expect(columnsTop(views('month', 0, daily), ['food'])).toBe(1500)
    expect(columnsTop(views('month', 0, daily), ['fun'])).toBe(1)
    expect(columnsTop(views('month', -1, daily), [])).toBe(800)
    expect(lineTop(views('month', 0, daily), [])).toBe(800)
    expect(lineTop(views('month', 0, daily), ['food'])).toBe(1500)
  })
  it('keeps amounts short enough for the margin', () => {
    expect([300, 2.5, 1500, 12500, 120000, 100000].map((n) => shortAmount(n, euros))).toEqual(['€300', '€2.50', '€1500', '€12.5k', '€120k', '€100k'])
  })
  it('names every day of a week, one day in seven of a month, and a few months of all time', () => {
    expect(axisNames(views('week'))).toHaveLength(7)
    expect(axisNames(views('month')).map((n) => n.name)).toEqual(['1', '8', '15', '22'])
    expect(axisNames(views('year'))).toHaveLength(12)
    const long = axisNames(views('all', 0, { '2021-03-01': day(1) }))
    expect(long.map((n) => n.name)).toEqual([expect.stringContaining('2022'), expect.stringContaining('2024')])
  })
})

describe('the slice under a touch', () => {
  const slices = [{ key: 'a', amount: 50 }, { key: 'b', amount: 25 }, { key: 'refund', amount: -5 }]
  it('goes clockwise from the top in the order given', () => {
    expect(sliceAt(106, 0, slices, 100)).toBe('a')
    expect(sliceAt(-75, 75, slices, 100)).toBe('b')
  })
  it('is nothing in the empty part, in the middle or outside', () => {
    expect(sliceAt(-75, -75, slices, 100)).toBeNull()
    expect(sliceAt(20, 20, slices, 100)).toBeNull()
    expect(sliceAt(160, 0, slices, 100)).toBeNull()
    expect(sliceAt(106, 0, slices, 0)).toBeNull()
  })
})
