import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  accountStatsForRange,
  dailyMapFromAccountPayload,
  dailyMapFromGroupPayload,
  dayInRange,
  groupStatsForRange,
  makeSpendForRangeFromPayload,
  overallBalance,
  restrictAccountPayloadToGroup,
} from './statsPayload'
import { computeBalances, computeSpendingTotals } from './settlement'
import { computeCategoryTotals } from './categoryStats'
import { roundCents } from './money'

// The brief's worked example (B5), hand-built as the RPCs return it for
// tz Europe/Rome. Members: A, B, Gi (guest), C (left).
const GROUP_PAYLOAD = {
  version: 1,
  time_zone: 'Europe/Rome',
  days: [
    {
      day: '2026-02-01',
      bill_count: 2,
      total: 4500,
      categories: { groceries: 900, household: 600, uncategorized: 3000 },
      members: {
        A: { paid: 3500, consumed: 1283 },
        B: { paid: 1000, consumed: 1683 },
        Gi: { paid: 0, consumed: 533 },
        C: { paid: 0, consumed: 1000 },
      },
      top_bills: [
        { id: 'dinner', title: 'Dinner', created_at: '2026-02-01T19:00:00+00:00', total: 3000, payer_ids: ['A', 'B'] },
        { id: 'super', title: 'Supermarket', created_at: '2026-01-31T23:30:00+00:00', total: 1500, payer_ids: ['A'] },
      ],
    },
    {
      day: '2026-02-10',
      bill_count: 1,
      total: 0,
      categories: {},
      members: { Gi: { paid: 0, consumed: 0 } },
      top_bills: [{ id: 'empty', title: 'Empty', created_at: '2026-02-10T10:00:00+00:00', total: 0, payer_ids: ['Gi'] }],
    },
    {
      day: '2026-03-01',
      bill_count: 1,
      total: 90000,
      categories: { rent: 90000 },
      members: { A: { paid: 0, consumed: 45000 }, B: { paid: 90000, consumed: 45000 } },
      top_bills: [{ id: 'rent', title: 'Rent', created_at: '2026-02-28T23:30:00+00:00', total: 90000, payer_ids: ['B'] }],
    },
  ],
}

const ACCOUNT_PAYLOAD = {
  version: 1,
  time_zone: 'Europe/Rome',
  groups: [
    { id: 'flat', name: 'Flat', is_personal: false, member_id: 'A', balance: -37783 },
    { id: 'me', name: 'Me', is_personal: true, member_id: 'Me-A', balance: 0 },
  ],
  categories: [
    { key: 'groceries', name: 'Groceries', color: 'teal' },
    { key: 'rent', name: 'Rent', color: 'blue' },
    { key: 'uncategorized', name: 'Uncategorized', color: null },
  ],
  days: [
    { day: '2026-02-01', group_id: 'flat', paid: 3500, consumed: 1283, categories: { groceries: 283, uncategorized: 1000 } },
    { day: '2026-02-01', group_id: 'me', paid: 250, consumed: 250, categories: { groceries: 250 } },
    { day: '2026-03-01', group_id: 'flat', paid: 0, consumed: 45000, categories: { rent: 45000 } },
  ],
  departed: [
    {
      snapshot_id: 'snap',
      group_id: 'old',
      group_name: 'Old trip',
      left_at: '2026-02-20T10:00:00+00:00',
      balance: -1230,
      balance_settled: false,
      days: [
        { day: '2026-01-15', paid: 0, consumed: 400, categories: {} },
        { day: '2026-02-03', paid: 1250, consumed: 625, categories: { groceries: 625 } },
      ],
    },
  ],
}

const FEB = { start: new Date(2026, 1, 1), end: new Date(2026, 2, 1) }
const JAN = { start: new Date(2026, 0, 1), end: new Date(2026, 1, 1) }
const ALL = { start: null, end: null }

describe('dayInRange', () => {
  it('treats the range as [start, end) on local dates, open when null', () => {
    expect(dayInRange('2026-02-01', FEB)).toBe(true)
    expect(dayInRange('2026-02-28', FEB)).toBe(true)
    expect(dayInRange('2026-03-01', FEB)).toBe(false)
    expect(dayInRange('2026-01-31', FEB)).toBe(false)
    expect(dayInRange('1999-01-01', ALL)).toBe(true)
    expect(dayInRange('2026-02-01', { start: new Date(2026, 1, 1), end: null })).toBe(true)
  })

  it('splits Monday-start weeks between Sunday and Monday', () => {
    const week = { start: new Date(2026, 0, 26), end: new Date(2026, 1, 2) } // Mon 26 Jan - Sun 1 Feb
    expect(dayInRange('2026-01-26', week)).toBe(true)
    expect(dayInRange('2026-02-01', week)).toBe(true)
    expect(dayInRange('2026-02-02', week)).toBe(false)
    expect(dayInRange('2026-01-25', week)).toBe(false)
  })

  it('handles leap-year, year and DST boundaries and an end-only bound', () => {
    const feb2024 = { start: new Date(2024, 1, 1), end: new Date(2024, 2, 1) }
    expect(dayInRange('2024-02-29', feb2024)).toBe(true)
    expect(dayInRange('2024-03-01', feb2024)).toBe(false)
    const year = { start: new Date(2026, 0, 1), end: new Date(2027, 0, 1) }
    expect(dayInRange('2025-12-31', year)).toBe(false)
    expect(dayInRange('2026-12-31', year)).toBe(true)
    expect(dayInRange('2027-01-01', year)).toBe(false)
    const dstWeek = { start: new Date(2026, 2, 23), end: new Date(2026, 2, 30) }
    expect(dayInRange('2026-03-29', dstWeek)).toBe(true)
    expect(dayInRange('2026-03-30', dstWeek)).toBe(false)
    expect(dayInRange('2026-02-28', { start: null, end: new Date(2026, 2, 1) })).toBe(true)
    expect(dayInRange('2026-03-01', { start: null, end: new Date(2026, 2, 1) })).toBe(false)
  })
})

describe('groupStatsForRange (B5, Feb 2026)', () => {
  const feb = groupStatsForRange(GROUP_PAYLOAD, FEB)

  it('gives the page figures', () => {
    expect(feb.total).toBe(45)
    expect(feb.billCount).toBe(3)
    expect(feb.avgBill).toBe(15)
    expect(feb.members).toEqual({
      A: { paid: 35, consumed: 12.83 },
      B: { paid: 10, consumed: 16.83 },
      Gi: { paid: 0, consumed: 5.33 },
      C: { paid: 0, consumed: 10 },
    })
    expect(feb.categories).toEqual({ uncategorized: 30, groceries: 9, household: 6 })
  })

  it('lists biggest bills by total desc with payer ids', () => {
    expect(feb.biggestBills).toEqual([
      { id: 'dinner', title: 'Dinner', total: 30, payerIds: ['A', 'B'] },
      { id: 'super', title: 'Supermarket', total: 15, payerIds: ['A'] },
      { id: 'empty', title: 'Empty', total: 0, payerIds: ['Gi'] },
    ])
  })

  it('buckets months, newest first, for year and all', () => {
    expect(feb.monthly).toEqual([['2026-02', 45]])
    expect(groupStatsForRange(GROUP_PAYLOAD, ALL).monthly).toEqual([
      ['2026-03', 900],
      ['2026-02', 45],
    ])
  })

  it('covers all time', () => {
    const all = groupStatsForRange(GROUP_PAYLOAD, ALL)
    expect(all.total).toBe(945)
    expect(all.billCount).toBe(4)
    expect(all.members.B).toEqual({ paid: 910, consumed: 466.83 })
    expect(all.avgBill).toBe(236.25)
    expect(all.biggestBills.map((b) => b.id)).toEqual(['rent', 'dinner', 'super', 'empty'])
  })

  it('compares against the previous period from the same payload', () => {
    const jan = groupStatsForRange(GROUP_PAYLOAD, JAN)
    expect(jan.total).toBe(0)
    expect(jan.billCount).toBe(0)
    expect(jan.avgBill).toBe(0)
    expect(jan.members).toEqual({})
    const mar = groupStatsForRange(GROUP_PAYLOAD, { start: new Date(2026, 2, 1), end: new Date(2026, 3, 1) })
    expect(mar.total).toBe(900)
    expect(feb.total - mar.total).toBe(-855)
  })

  it('selects a Monday-start week', () => {
    const week = groupStatsForRange(GROUP_PAYLOAD, { start: new Date(2026, 0, 26), end: new Date(2026, 1, 2) })
    expect(week.billCount).toBe(2)
    expect(week.total).toBe(45)
    expect(groupStatsForRange(GROUP_PAYLOAD, { start: new Date(2026, 1, 2), end: new Date(2026, 1, 9) }).billCount).toBe(0)
  })

  it('breaks ties on created_at then id, and keeps only five', () => {
    const bill = (id, createdAt) => ({ id, title: id, created_at: createdAt, total: 100, payer_ids: [] })
    const payload = {
      days: [
        {
          day: '2026-02-01',
          bill_count: 3,
          total: 300,
          categories: {},
          members: {},
          top_bills: [bill('a', '2026-02-01T10:00:00+00:00'), bill('b', '2026-02-01T11:00:00+00:00'), bill('c', '2026-02-01T11:00:00+00:00')],
        },
        {
          day: '2026-02-02',
          bill_count: 3,
          total: 300,
          categories: {},
          members: {},
          top_bills: [bill('d', '2026-02-02T10:00:00+00:00'), bill('e', '2026-02-02T10:00:00+00:00'), bill('f', '2026-02-02T09:00:00+00:00')],
        },
      ],
    }
    const ids = groupStatsForRange(payload, ALL).biggestBills.map((b) => b.id)
    expect(ids).toEqual(['e', 'd', 'f', 'c', 'b'])
  })

  it('copes with a missing payload', () => {
    expect(groupStatsForRange(null, ALL).total).toBe(0)
  })

  it('returns the empty shape for a null payload, no days, or a range with no days', () => {
    const empty = { total: 0, billCount: 0, avgBill: 0, members: {}, categories: {}, monthly: [], biggestBills: [] }
    expect(groupStatsForRange(null, ALL)).toEqual(empty)
    expect(groupStatsForRange({ version: 1, time_zone: 'UTC', days: [] }, ALL)).toEqual(empty)
    expect(groupStatsForRange(GROUP_PAYLOAD, { start: new Date(2025, 0, 1), end: new Date(2025, 1, 1) })).toEqual(empty)
  })

  it('sums integer cents without float drift or per-day rounding loss', () => {
    const day = (d, cat, consumed) => ({
      day: d,
      bill_count: 1,
      total: 1000,
      categories: { groceries: cat },
      members: { A: { paid: 1000, consumed } },
      top_bills: [],
    })
    const res = groupStatsForRange({ days: [day('2026-02-01', 10, 333), day('2026-02-02', 20, 333)] }, FEB)
    expect(res.categories.groceries).toBe(0.3)
    expect(res.members.A.consumed).toBe(6.66)
  })

  it('keeps negative totals, net-zero categories and members with zero amounts', () => {
    const payload = {
      days: [
        { day: '2026-02-01', bill_count: 1, total: 500, categories: { groceries: 500, household: 0 }, members: { A: { paid: 500, consumed: 500 } }, top_bills: [] },
        { day: '2026-02-02', bill_count: 1, total: -800, categories: { groceries: -500, uncategorized: -300 }, members: { A: { paid: -800, consumed: -800 } }, top_bills: [] },
        { day: '2026-02-03', bill_count: 1, total: 0, categories: {}, members: { B: { paid: 0, consumed: 0 } }, top_bills: [] },
      ],
    }
    const res = groupStatsForRange(payload, FEB)
    expect(res.total).toBe(-3)
    expect(res.billCount).toBe(3)
    expect(res.avgBill).toBe(-1)
    expect(res.categories).toEqual({ groceries: 0, household: 0, uncategorized: -3 })
    expect(res.members.B).toEqual({ paid: 0, consumed: 0 })
  })

  it('orders months newest first across years and sums several days in a month', () => {
    const day = (d, total) => ({ day: d, bill_count: 1, total, categories: {}, members: {}, top_bills: [] })
    const payload = { days: [day('2025-12-10', 1000), day('2026-01-05', 2000), day('2026-01-20', 550), day('2026-03-01', 300)] }
    expect(groupStatsForRange(payload, ALL).monthly).toEqual([
      ['2026-03', 3],
      ['2026-01', 25.5],
      ['2025-12', 10],
    ])
  })

  it('does not mutate the payload', () => {
    const snapshot = JSON.stringify(GROUP_PAYLOAD)
    groupStatsForRange(GROUP_PAYLOAD, FEB)
    groupStatsForRange(GROUP_PAYLOAD, ALL)
    expect(JSON.stringify(GROUP_PAYLOAD)).toBe(snapshot)
  })
})

describe('accountStatsForRange (B5, Feb 2026)', () => {
  const feb = accountStatsForRange(ACCOUNT_PAYLOAD, FEB)

  it('sums fronted and share over live groups and departed days', () => {
    expect(feb.paid).toBe(50)
    expect(feb.consumed).toBe(21.58)
  })

  it('rolls categories up by key with the payload names', () => {
    expect(feb.categories).toEqual({
      groceries: { name: 'Groceries', amount: 11.58 },
      uncategorized: { name: 'Uncategorized', amount: 10 },
    })
  })

  it('lists live groups in payload order then departed rows', () => {
    expect(feb.byGroup).toEqual([
      { id: 'flat', name: 'Flat', left: false, paid: 35, consumed: 12.83 },
      { id: 'me', name: 'Me', left: false, paid: 2.5, consumed: 2.5 },
      {
        id: 'old',
        snapshotId: 'snap',
        name: 'Old trip',
        left: true,
        balance: -12.3,
        balanceSettled: false,
        paid: 12.5,
        consumed: 6.25,
      },
    ])
  })

  it('gives live groups 0/0 and keeps departed rows when nothing falls in the period', () => {
    const jan = accountStatsForRange(ACCOUNT_PAYLOAD, JAN)
    expect(jan.byGroup.map((g) => [g.id, g.paid, g.consumed])).toEqual([
      ['flat', 0, 0],
      ['me', 0, 0],
      ['old', 0, 4],
    ])
    expect(jan.paid).toBe(0)
    expect(jan.consumed).toBe(4)
    expect(jan.categories).toEqual({})
  })

  it('keeps live groups at 0/0 and departed rows unfiltered in a month with only live spend', () => {
    const mar = accountStatsForRange(ACCOUNT_PAYLOAD, { start: new Date(2026, 2, 1), end: new Date(2026, 3, 1) })
    expect(mar.paid).toBe(0)
    expect(mar.byGroup).toEqual([
      { id: 'flat', name: 'Flat', left: false, paid: 0, consumed: 450 },
      { id: 'me', name: 'Me', left: false, paid: 0, consumed: 0 },
      { id: 'old', snapshotId: 'snap', name: 'Old trip', left: true, balance: -12.3, balanceSettled: false, paid: 0, consumed: 0 },
    ])
  })

  it('scopes departed days to the selected range in the monthly buckets', () => {
    const payload = structuredClone(ACCOUNT_PAYLOAD)
    payload.departed[0].days.unshift({ day: '2025-11-10', paid: 4000, consumed: 2000, categories: { groceries: 2000 } })
    const year = { start: new Date(2026, 0, 1), end: new Date(2027, 0, 1) }
    expect(accountStatsForRange(payload, year).monthly.map(([m]) => m)).not.toContain('2025-11')
    expect(accountStatsForRange(payload, ALL).monthly).toContainEqual(['2025-11', 40])
  })

  it('includes negative fronted amounts in the monthly buckets', () => {
    const payload = {
      groups: [{ id: 'flat', name: 'Flat', is_personal: false, member_id: 'A', balance: 0 }],
      categories: [],
      days: [
        { day: '2026-01-10', group_id: 'flat', paid: -1500, consumed: -500, categories: {} },
        { day: '2026-02-01', group_id: 'flat', paid: 2000, consumed: 1000, categories: {} },
        { day: '2026-02-02', group_id: 'flat', paid: -500, consumed: -250, categories: {} },
      ],
      departed: [],
    }
    const res = accountStatsForRange(payload, { start: new Date(2026, 0, 1), end: new Date(2027, 0, 1) })
    expect(res.paid).toBe(0)
    expect(res.monthly).toEqual([
      ['2026-02', 15],
      ['2026-01', -15],
    ])
  })

  it('returns the empty shape for an empty or null payload', () => {
    const expected = { paid: 0, consumed: 0, byGroup: [], categories: {}, monthly: [] }
    expect(accountStatsForRange({ groups: [], categories: [], days: [], departed: [] }, ALL)).toEqual(expected)
    expect(accountStatsForRange(null, FEB)).toEqual(expected)
  })

  it('sums live and departed cents without float drift', () => {
    const payload = {
      groups: [{ id: 'flat', name: 'Flat', is_personal: false, member_id: 'A', balance: 0 }],
      categories: [{ key: 'snacks', name: 'Snacks', color: 'amber' }],
      days: [{ day: '2026-02-01', group_id: 'flat', paid: 10, consumed: 10, categories: { snacks: 10 } }],
      departed: [
        {
          snapshot_id: 'snap',
          group_id: 'old',
          group_name: 'Old',
          left_at: '2026-02-10T00:00:00Z',
          balance: 0,
          balance_settled: true,
          days: [{ day: '2026-02-02', paid: 20, consumed: 20, categories: { snacks: 20 } }],
        },
      ],
    }
    const res = accountStatsForRange(payload, FEB)
    expect(res.paid).toBe(0.3)
    expect(res.consumed).toBe(0.3)
    expect(res.categories.snacks.amount).toBe(0.3)
  })

  it('does not mutate the payload', () => {
    const snapshot = JSON.stringify(ACCOUNT_PAYLOAD)
    accountStatsForRange(ACCOUNT_PAYLOAD, FEB)
    accountStatsForRange(ACCOUNT_PAYLOAD, ALL)
    expect(JSON.stringify(ACCOUNT_PAYLOAD)).toBe(snapshot)
  })

  it('buckets fronted by month, including departed groups, with no <= 0 skip', () => {
    const all = accountStatsForRange(ACCOUNT_PAYLOAD, ALL)
    expect(all.monthly).toEqual([
      ['2026-03', 0],
      ['2026-02', 50],
      ['2026-01', 0],
    ])
    expect(all.paid).toBe(50)
    expect(all.consumed).toBe(475.58)
  })

  it('compares against the previous period from the same payload', () => {
    const mar = accountStatsForRange(ACCOUNT_PAYLOAD, { start: new Date(2026, 2, 1), end: new Date(2026, 3, 1) })
    expect(mar.consumed).toBe(450)
    expect(mar.categories).toEqual({ rent: { name: 'Rent', amount: 450 } })
  })

  it('falls back to the key when a category has no name entry', () => {
    const payload = { ...ACCOUNT_PAYLOAD, categories: [] }
    expect(accountStatsForRange(payload, FEB).categories.groceries.name).toBe('groceries')
  })
})

describe('overallBalance', () => {
  it('adds live balances and unsettled departed ones', () => {
    expect(overallBalance(ACCOUNT_PAYLOAD)).toBe(-390.13)
  })

  it('ignores settled departed balances', () => {
    const settled = {
      ...ACCOUNT_PAYLOAD,
      departed: [{ ...ACCOUNT_PAYLOAD.departed[0], balance_settled: true }],
    }
    expect(overallBalance(settled)).toBe(-377.83)
  })

  it('is zero for an empty payload', () => {
    expect(overallBalance({ groups: [], departed: [], days: [], categories: [] })).toBe(0)
  })

  it('mixes positive and negative live and unsettled balances, skipping settled ones', () => {
    const payload = {
      groups: [
        { id: 'a', balance: 1000 },
        { id: 'b', balance: -250 },
      ],
      departed: [
        { snapshot_id: 's1', balance: 99999, balance_settled: true },
        { snapshot_id: 's2', balance: 510, balance_settled: false },
        { snapshot_id: 's3', balance: -240, balance_settled: false },
      ],
    }
    expect(overallBalance(payload)).toBe(10.2)
  })

  it('is zero for a null payload and sums cents without float drift', () => {
    expect(overallBalance(null)).toBe(0)
    expect(overallBalance({ groups: [], departed: [] })).toBe(0)
    expect(
      overallBalance({ groups: [{ id: 'a', balance: 10 }], departed: [{ snapshot_id: 's', balance: 20, balance_settled: false }] }),
    ).toBe(0.3)
  })
})

describe('makeSpendForRangeFromPayload', () => {
  it('returns the category spend for any range', () => {
    const spend = makeSpendForRangeFromPayload(ACCOUNT_PAYLOAD)
    expect(spend(FEB)).toEqual({
      groceries: { name: 'Groceries', amount: 11.58 },
      uncategorized: { name: 'Uncategorized', amount: 10 },
    })
    expect(spend({ start: new Date(2026, 1, 2), end: new Date(2026, 1, 9) })).toEqual({
      groceries: { name: 'Groceries', amount: 6.25 },
    })
    expect(spend(ALL).rent).toEqual({ name: 'Rent', amount: 450 })
  })

  it('combines every month for all time and is empty for a month without categorised spend', () => {
    const spend = makeSpendForRangeFromPayload(ACCOUNT_PAYLOAD)
    expect(spend(ALL)).toEqual({
      groceries: { name: 'Groceries', amount: 11.58 },
      uncategorized: { name: 'Uncategorized', amount: 10 },
      rent: { name: 'Rent', amount: 450 },
    })
    expect(spend(JAN)).toEqual({})
  })

  it('returns an empty object for a null or empty payload', () => {
    expect(makeSpendForRangeFromPayload(null)(ALL)).toEqual({})
    expect(makeSpendForRangeFromPayload({ groups: [], categories: [], days: [], departed: [] })(FEB)).toEqual({})
  })
})

describe('dailyMapFromGroupPayload', () => {
  it('turns each day into euros with its categories by id', () => {
    expect(dailyMapFromGroupPayload(GROUP_PAYLOAD)).toEqual({
      '2026-02-01': { total: 45, categories: { groceries: 9, household: 6, uncategorized: 30 } },
      '2026-02-10': { total: 0, categories: {} },
      '2026-03-01': { total: 900, categories: { rent: 900 } },
    })
  })

  it('is empty for a null or empty payload', () => {
    expect(dailyMapFromGroupPayload(null)).toEqual({})
    expect(dailyMapFromGroupPayload({ days: [] })).toEqual({})
  })
})

describe('dailyMapFromAccountPayload', () => {
  it('sums my share over live groups per day and adds departed days', () => {
    const daily = dailyMapFromAccountPayload(ACCOUNT_PAYLOAD)
    expect(daily['2026-02-01']).toEqual({ total: 15.33, categories: { groceries: 5.33, uncategorized: 10 } })
    expect(daily['2026-03-01']).toEqual({ total: 450, categories: { rent: 450 } })
    expect(daily['2026-02-03']).toEqual({ total: 6.25, categories: { groceries: 6.25 } })
    expect(daily['2026-01-15']).toEqual({ total: 4, categories: {} })
  })

  it('can be limited to one live group, leaving departed groups out', () => {
    const daily = dailyMapFromAccountPayload(ACCOUNT_PAYLOAD, { groupId: 'me' })
    expect(daily).toEqual({ '2026-02-01': { total: 2.5, categories: { groceries: 2.5 } } })
  })

  it('is empty for a null payload', () => {
    expect(dailyMapFromAccountPayload(null)).toEqual({})
    expect(dailyMapFromAccountPayload(null, { groupId: 'x' })).toEqual({})
  })
})

describe('restrictAccountPayloadToGroup', () => {
  it("keeps only that group's live days and drops departed groups", () => {
    const here = restrictAccountPayloadToGroup(ACCOUNT_PAYLOAD, 'flat')
    expect(here.departed).toEqual([])
    expect(here.days.every((d) => d.group_id === 'flat')).toBe(true)
    expect(makeSpendForRangeFromPayload(here)(FEB)).toEqual({
      groceries: { name: 'Groceries', amount: 2.83 },
      uncategorized: { name: 'Uncategorized', amount: 10 },
    })
  })
})

describe('golden fixture page-maths parity (stats-parity.expected.json)', () => {
  const fixtureDir = path.resolve(process.cwd(), 'supabase/db-checks/fixtures')
  const fixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'stats-parity.json'), 'utf8'))
  const golden = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'stats-parity.expected.json'), 'utf8'))

  function rawGroupSlice(groupId) {
    const payersByBill = new Map()
    for (const p of fixture.bill_payers) {
      const list = payersByBill.get(p.bill_id) || []
      list.push(p)
      payersByBill.set(p.bill_id, list)
    }
    const bills = fixture.bills
      .filter((b) => b.group_id === groupId)
      .map((b) => ({ ...b, payers: payersByBill.get(b.id) || [] }))
    const billIds = new Set(bills.map((b) => b.id))
    const items = fixture.items.filter((i) => billIds.has(i.bill_id))
    const itemIds = new Set(items.map((i) => i.id))
    const itemShares = fixture.item_shares
      .filter((s) => itemIds.has(s.item_id))
      .map((s) => ({ item_id: s.item_id, user_id: s.member_id, shares: s.shares }))
    const payments = fixture.payments
      .filter((p) => p.group_id === groupId)
      .map((p) => ({ from_user: p.from_member, to_user: p.to_member, amount: p.amount }))
    return { bills, items, itemShares, payments }
  }

  it('groupStatsForRange on ALL UTC golden payloads matches legacy settlement/category maths across all 10 groups', () => {
    const utcCases = fixture.cases.filter((c) => c.fn === 'get_group_stats' && c.name.endsWith(':utc'))
    expect(utcCases).toHaveLength(10)

    for (const caseDef of utcCases) {
      const groupId = caseDef.args.target_group_id
      const isRounds = caseDef.name === 'group_stats:rounds:utc'
      const payload = golden[caseDef.name]
      expect(payload, `missing golden for ${caseDef.name}`).toBeTruthy()

      const slice = rawGroupSlice(groupId)
      const fromPayload = groupStatsForRange(payload, ALL)
      const legacyTotals = computeSpendingTotals(slice)
      const legacyCategories = computeCategoryTotals(slice)

      expect(fromPayload.billCount, `${caseDef.name} billCount`).toBe(slice.bills.length)
      expect(fromPayload.categories, `${caseDef.name} categories`).toEqual(legacyCategories)
      const memberIds = new Set([...Object.keys(legacyTotals), ...Object.keys(fromPayload.members)])
      for (const memberId of memberIds) {
        const got = fromPayload.members[memberId] || { paid: 0, consumed: 0 }
        const want = legacyTotals[memberId] || { paid: 0, consumed: 0 }
        expect(got.paid, `${caseDef.name}:${memberId} paid`).toBe(want.paid)
        if (isRounds) {
          // Per docs/brief/stats-rpcs.md, `rounds` deliberately breaks the
          // single-fractional-day-per-period precondition (1-cent rounding gap).
          expect(Math.abs(got.consumed - want.consumed), `${caseDef.name}:${memberId} consumed`).toBeLessThanOrEqual(0.011)
        } else {
          expect(got.consumed, `${caseDef.name}:${memberId} consumed`).toBe(want.consumed)
        }
      }
    }
  })

  it('overallBalance on golden account payloads matches independent legacy computeBalances + unsettled snapshots across every fixture user', () => {
    for (const userKey of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const caseDef = fixture.cases.find((c) => c.name === `account_stats:${userKey}:utc`)
      const me = caseDef.as_user
      const payload = golden[caseDef.name]
      expect(payload, `missing golden for user ${userKey}`).toBeTruthy()

      const myActiveRows = fixture.group_members.filter((m) => m.user_id === me && m.active)
      const liveIds = new Set(myActiveRows.map((m) => m.group_id))
      let legacySum = 0
      for (const m of myActiveRows) {
        const balances = computeBalances(rawGroupSlice(m.group_id))
        legacySum += balances[m.id] || 0
      }
      for (const snap of fixture.departure_snapshots) {
        if (snap.user_id === me && !liveIds.has(snap.group_id) && !snap.balance_settled) {
          legacySum += Number(snap.balance)
        }
      }

      expect(overallBalance(payload), `user ${userKey}`).toBe(roundCents(legacySum) / 100)
    }
  })

  it('preserves sub-second ordering in biggestBills for equal-total bills within the same second', () => {
    const payload = {
      version: 1,
      time_zone: 'UTC',
      days: [
        {
          day: '2026-06-01',
          bill_count: 2,
          total: 4000,
          categories: {},
          members: {},
          top_bills: [
            { id: '00000000-0000-0000-0000-000000000009', title: 'Earlier higher UUID', created_at: '2026-06-01T10:00:00.200100+00:00', total: 2000, payer_ids: [] },
            { id: '00000000-0000-0000-0000-000000000001', title: 'Later lower UUID', created_at: '2026-06-01T10:00:00.200900+00:00', total: 2000, payer_ids: [] },
          ],
        },
      ],
    }
    expect(groupStatsForRange(payload, ALL).biggestBills.map((b) => b.title)).toEqual([
      'Later lower UUID',
      'Earlier higher UUID',
    ])
  })
})
