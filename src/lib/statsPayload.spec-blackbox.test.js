import { describe, expect, it } from 'vitest'
import {
  dayInRange,
  groupStatsForRange,
  accountStatsForRange,
  overallBalance,
  makeSpendForRangeFromPayload,
} from './statsPayload'

// Fixed IDs for invented B5 ("Flat") worked example data.
const G_FLAT = '11111111-1111-4111-8111-111111111111'
const G_ME = '22222222-2222-4222-8222-222222222222'
const G_OLD = '33333333-3333-4333-8333-333333333333'
const SNAP_OLD = '44444444-4444-4444-8444-444444444444'

const M_A = 'aaaa0001-0000-4000-8000-000000000001'
const M_B = 'bbbb0002-0000-4000-8000-000000000002'
const M_GI = 'cccc0003-0000-4000-8000-000000000003'
const M_C = 'dddd0004-0000-4000-8000-000000000004'
const M_A_ME = 'aaaa0005-0000-4000-8000-000000000005'

const CAT_GROCERIES = 'cat00001-0000-4000-8000-000000000001'
const CAT_HOUSEHOLD = 'cat00002-0000-4000-8000-000000000002'
const CAT_RENT = 'cat00003-0000-4000-8000-000000000003'

const BILL_DINNER = 'b1110001-0000-4000-8000-000000000001'
const BILL_SUPER = 'b1110002-0000-4000-8000-000000000002'
const BILL_EMPTY = 'b1110003-0000-4000-8000-000000000003'
const BILL_RENT = 'b1110004-0000-4000-8000-000000000004'

const ALL_RANGE = { start: null, end: null }
const FEB_2026 = { start: new Date(2026, 1, 1), end: new Date(2026, 2, 1) }
const YEAR_2026 = { start: new Date(2026, 0, 1), end: new Date(2027, 0, 1) }

function makeB5GroupPayload() {
  return {
    version: 1,
    time_zone: 'Europe/Rome',
    days: [
      {
        day: '2026-02-01',
        bill_count: 2,
        total: 4500,
        categories: {
          [CAT_GROCERIES]: 900,
          [CAT_HOUSEHOLD]: 600,
          uncategorized: 3000,
        },
        members: {
          [M_A]: { paid: 3500, consumed: 1283 },
          [M_B]: { paid: 1000, consumed: 1683 },
          [M_GI]: { paid: 0, consumed: 533 },
          [M_C]: { paid: 0, consumed: 1000 },
        },
        top_bills: [
          {
            id: BILL_DINNER,
            title: 'Dinner',
            created_at: '2026-02-01T19:00:00+00:00',
            total: 3000,
            payer_ids: [M_A, M_B],
          },
          {
            id: BILL_SUPER,
            title: 'Supermarket',
            created_at: '2026-01-31T23:30:00+00:00',
            total: 1500,
            payer_ids: [M_A],
          },
        ],
      },
      {
        day: '2026-02-10',
        bill_count: 1,
        total: 0,
        categories: {},
        members: {
          [M_GI]: { paid: 0, consumed: 0 },
        },
        top_bills: [
          {
            id: BILL_EMPTY,
            title: 'Empty',
            created_at: '2026-02-10T10:00:00+00:00',
            total: 0,
            payer_ids: [M_GI],
          },
        ],
      },
      {
        day: '2026-03-01',
        bill_count: 1,
        total: 90000,
        categories: {
          [CAT_RENT]: 90000,
        },
        members: {
          [M_A]: { paid: 0, consumed: 45000 },
          [M_B]: { paid: 90000, consumed: 45000 },
        },
        top_bills: [
          {
            id: BILL_RENT,
            title: 'Rent',
            created_at: '2026-02-28T23:30:00+00:00',
            total: 90000,
            payer_ids: [M_B],
          },
        ],
      },
    ],
  }
}

function makeB5AccountPayload() {
  return {
    version: 1,
    time_zone: 'Europe/Rome',
    groups: [
      { id: G_FLAT, name: 'Flat', is_personal: false, member_id: M_A, balance: -37783 },
      { id: G_ME, name: 'Me', is_personal: true, member_id: M_A_ME, balance: 0 },
    ],
    categories: [
      { key: 'groceries', name: 'Groceries', color: 'teal' },
      { key: 'rent', name: 'Rent', color: 'indigo' },
      { key: 'uncategorized', name: 'Uncategorized', color: null },
    ],
    days: [
      {
        day: '2026-02-01',
        group_id: G_FLAT,
        paid: 3500,
        consumed: 1283,
        categories: { groceries: 283, uncategorized: 1000 },
      },
      {
        day: '2026-02-01',
        group_id: G_ME,
        paid: 250,
        consumed: 250,
        categories: { groceries: 250 },
      },
      {
        day: '2026-03-01',
        group_id: G_FLAT,
        paid: 0,
        consumed: 45000,
        categories: { rent: 45000 },
      },
    ],
    departed: [
      {
        snapshot_id: SNAP_OLD,
        group_id: G_OLD,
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
}

describe('dayInRange', () => {
  it('returns true for any day when start and end are null (all time)', () => {
    expect(dayInRange('2026-02-01', ALL_RANGE)).toBe(true)
    expect(dayInRange('1999-12-31', ALL_RANGE)).toBe(true)
    expect(dayInRange('2099-01-01', ALL_RANGE)).toBe(true)
  })

  it('uses half-open [start, end) semantics at exact month boundaries', () => {
    expect(dayInRange('2026-01-31', FEB_2026)).toBe(false)
    expect(dayInRange('2026-02-01', FEB_2026)).toBe(true)
    expect(dayInRange('2026-02-28', FEB_2026)).toBe(true)
    expect(dayInRange('2026-03-01', FEB_2026)).toBe(false)
  })

  it('handles leap-year February boundaries accurately', () => {
    const feb2024 = { start: new Date(2024, 1, 1), end: new Date(2024, 2, 1) }
    expect(dayInRange('2024-02-28', feb2024)).toBe(true)
    expect(dayInRange('2024-02-29', feb2024)).toBe(true)
    expect(dayInRange('2024-03-01', feb2024)).toBe(false)
  })

  it('handles year boundaries accurately', () => {
    expect(dayInRange('2025-12-31', YEAR_2026)).toBe(false)
    expect(dayInRange('2026-01-01', YEAR_2026)).toBe(true)
    expect(dayInRange('2026-12-31', YEAR_2026)).toBe(true)
    expect(dayInRange('2027-01-01', YEAR_2026)).toBe(false)
  })

  it('handles DST transition days within monthly and weekly bounds', () => {
    const mar2026 = { start: new Date(2026, 2, 1), end: new Date(2026, 3, 1) }
    const oct2026 = { start: new Date(2026, 9, 1), end: new Date(2026, 10, 1) }
    expect(dayInRange('2026-03-29', mar2026)).toBe(true)
    expect(dayInRange('2026-10-25', oct2026)).toBe(true)

    const dstWeek = { start: new Date(2026, 2, 23), end: new Date(2026, 2, 30) }
    expect(dayInRange('2026-03-29', dstWeek)).toBe(true)
    expect(dayInRange('2026-03-30', dstWeek)).toBe(false)
  })

  it('supports one-sided bounds (only start or only end)', () => {
    expect(dayInRange('2026-02-01', { start: new Date(2026, 1, 1), end: null })).toBe(true)
    expect(dayInRange('2026-01-31', { start: new Date(2026, 1, 1), end: null })).toBe(false)
    expect(dayInRange('2026-02-28', { start: null, end: new Date(2026, 2, 1) })).toBe(true)
    expect(dayInRange('2026-03-01', { start: null, end: new Date(2026, 2, 1) })).toBe(false)
  })
})

describe('groupStatsForRange', () => {
  it('reproduces the B5 worked example for Feb 2026 exactly', () => {
    const res = groupStatsForRange(makeB5GroupPayload(), FEB_2026)

    expect(res.total).toBe(45)
    expect(res.billCount).toBe(3)
    expect(res.avgBill).toBe(15)
    expect(res.members).toEqual({
      [M_A]: { paid: 35, consumed: 12.83 },
      [M_B]: { paid: 10, consumed: 16.83 },
      [M_GI]: { paid: 0, consumed: 5.33 },
      [M_C]: { paid: 0, consumed: 10 },
    })
    expect(res.categories).toEqual({
      [CAT_GROCERIES]: 9,
      [CAT_HOUSEHOLD]: 6,
      uncategorized: 30,
    })
    expect(res.monthly).toEqual([['2026-02', 45]])
    expect(res.biggestBills).toEqual([
      { id: BILL_DINNER, title: 'Dinner', total: 30, payerIds: [M_A, M_B] },
      { id: BILL_SUPER, title: 'Supermarket', total: 15, payerIds: [M_A] },
      { id: BILL_EMPTY, title: 'Empty', total: 0, payerIds: [M_GI] },
    ])
  })

  it('aggregates across all days for all-time range with monthly descending', () => {
    const res = groupStatsForRange(makeB5GroupPayload(), ALL_RANGE)

    expect(res.total).toBe(945)
    expect(res.billCount).toBe(4)
    expect(res.avgBill).toBe(236.25)
    expect(res.monthly).toEqual([
      ['2026-03', 900],
      ['2026-02', 45],
    ])
    expect(res.biggestBills.map((b) => b.id)).toEqual([
      BILL_RENT,
      BILL_DINNER,
      BILL_SUPER,
      BILL_EMPTY,
    ])
  })

  it('handles null payload, empty days, and ranges with no matching days safely', () => {
    const emptyExpected = {
      total: 0,
      billCount: 0,
      avgBill: 0,
      members: {},
      categories: {},
      monthly: [],
      biggestBills: [],
    }
    expect(groupStatsForRange(null, ALL_RANGE)).toEqual(emptyExpected)
    expect(groupStatsForRange({ version: 1, time_zone: 'UTC', days: [] }, ALL_RANGE)).toEqual(emptyExpected)
    expect(
      groupStatsForRange(makeB5GroupPayload(), {
        start: new Date(2025, 0, 1),
        end: new Date(2025, 1, 1),
      })
    ).toEqual(emptyExpected)
  })

  it('uses integer-cent summation without float drift and honours per-day rounding (Behaviour change #1)', () => {
    const payload = {
      version: 1,
      time_zone: 'UTC',
      days: [
        {
          day: '2026-02-01',
          bill_count: 1,
          total: 1000,
          categories: { [CAT_GROCERIES]: 10 },
          members: { [M_A]: { paid: 1000, consumed: 333 } },
          top_bills: [],
        },
        {
          day: '2026-02-02',
          bill_count: 1,
          total: 1000,
          categories: { [CAT_GROCERIES]: 20 },
          members: { [M_A]: { paid: 1000, consumed: 333 } },
          top_bills: [],
        },
      ],
    }

    const res = groupStatsForRange(payload, FEB_2026)
    // 10 + 20 cents = 0.3 exact (not 0.30000000000000004)
    expect(res.categories[CAT_GROCERIES]).toBe(0.3)
    // 333 + 333 cents across 2 days = 6.66 (not 6.67)
    expect(res.members[M_A].consumed).toBe(6.66)
  })

  it('preserves negative totals, net-zero categories, and itemless bills', () => {
    const payload = {
      version: 1,
      time_zone: 'UTC',
      days: [
        {
          day: '2026-02-01',
          bill_count: 1,
          total: 500,
          categories: { [CAT_GROCERIES]: 500, [CAT_HOUSEHOLD]: 0 },
          members: { [M_A]: { paid: 500, consumed: 500 } },
          top_bills: [],
        },
        {
          day: '2026-02-02',
          bill_count: 1,
          total: -800,
          categories: { [CAT_GROCERIES]: -500, uncategorized: -300 },
          members: { [M_A]: { paid: -800, consumed: -800 } },
          top_bills: [],
        },
        {
          day: '2026-02-03',
          bill_count: 1,
          total: 0,
          categories: {},
          members: { [M_B]: { paid: 0, consumed: 0 } },
          top_bills: [],
        },
      ],
    }

    const res = groupStatsForRange(payload, FEB_2026)
    expect(res.total).toBe(-3)
    expect(res.billCount).toBe(3)
    expect(res.avgBill).toBe(-1)
    expect(res.categories).toEqual({
      [CAT_GROCERIES]: 0,
      [CAT_HOUSEHOLD]: 0,
      uncategorized: -3,
    })
    expect(res.members[M_B]).toEqual({ paid: 0, consumed: 0 })
  })

  it('merges biggestBills across days, caps at 5, and breaks ties by total desc, created_at desc, id desc', () => {
    const payload = {
      version: 1,
      time_zone: 'UTC',
      days: [
        {
          day: '2026-02-01',
          bill_count: 4,
          total: 9000,
          categories: {},
          members: {},
          top_bills: [
            { id: 'bill-a', title: 'Tie older', created_at: '2026-02-01T10:00:00+00:00', total: 2000, payer_ids: [M_A] },
            { id: 'bill-b', title: 'Tie same ts low id', created_at: '2026-02-01T12:00:00+00:00', total: 2000, payer_ids: [M_A] },
            { id: 'bill-z', title: 'Tie same ts high id', created_at: '2026-02-01T12:00:00+00:00', total: 2000, payer_ids: [M_B] },
            { id: 'bill-small', title: 'Smallest', created_at: '2026-02-01T20:00:00+00:00', total: 100, payer_ids: [] },
          ],
        },
        {
          day: '2026-02-05',
          bill_count: 3,
          total: 10000,
          categories: {},
          members: {},
          top_bills: [
            { id: 'bill-top', title: 'Biggest', created_at: '2026-02-05T08:00:00+00:00', total: 5000, payer_ids: [M_A, M_B] },
            { id: 'bill-newer-tie', title: 'Tie newest', created_at: '2026-02-05T09:00:00+00:00', total: 2000, payer_ids: [M_B] },
            { id: 'bill-mid', title: 'Sixth bill', created_at: '2026-02-05T10:00:00+00:00', total: 1500, payer_ids: [M_A] },
          ],
        },
      ],
    }

    const res = groupStatsForRange(payload, FEB_2026)
    expect(res.biggestBills).toHaveLength(5)
    expect(res.biggestBills).toEqual([
      { id: 'bill-top', title: 'Biggest', total: 50, payerIds: [M_A, M_B] },
      { id: 'bill-newer-tie', title: 'Tie newest', total: 20, payerIds: [M_B] },
      { id: 'bill-z', title: 'Tie same ts high id', total: 20, payerIds: [M_B] },
      { id: 'bill-b', title: 'Tie same ts low id', total: 20, payerIds: [M_A] },
      { id: 'bill-a', title: 'Tie older', total: 20, payerIds: [M_A] },
    ])
  })

  it('orders monthly buckets descending across years and sums multiple days per month', () => {
    const payload = {
      version: 1,
      time_zone: 'UTC',
      days: [
        { day: '2025-12-10', bill_count: 1, total: 1000, categories: {}, members: {}, top_bills: [] },
        { day: '2026-01-05', bill_count: 1, total: 2000, categories: {}, members: {}, top_bills: [] },
        { day: '2026-01-20', bill_count: 1, total: 550, categories: {}, members: {}, top_bills: [] },
        { day: '2026-03-01', bill_count: 1, total: 300, categories: {}, members: {}, top_bills: [] },
      ],
    }

    const res = groupStatsForRange(payload, ALL_RANGE)
    expect(res.monthly).toEqual([
      ['2026-03', 3],
      ['2026-01', 25.5],
      ['2025-12', 10],
    ])
  })

  it('does not mutate the input payload', () => {
    const payload = makeB5GroupPayload()
    const snapshot = JSON.stringify(payload)
    groupStatsForRange(payload, FEB_2026)
    groupStatsForRange(payload, ALL_RANGE)
    expect(JSON.stringify(payload)).toBe(snapshot)
  })
})

describe('accountStatsForRange', () => {
  it('reproduces the B5 worked example for Feb 2026 as Ua', () => {
    const res = accountStatsForRange(makeB5AccountPayload(), FEB_2026)

    expect(res.paid).toBe(50)
    expect(res.consumed).toBe(21.58)
    expect(res.categories).toEqual({
      groceries: { name: 'Groceries', amount: 11.58 },
      uncategorized: { name: 'Uncategorized', amount: 10 },
    })
    expect(res.byGroup).toEqual([
      { id: G_FLAT, name: 'Flat', left: false, paid: 35, consumed: 12.83 },
      { id: G_ME, name: 'Me', left: false, paid: 2.5, consumed: 2.5 },
      {
        id: G_OLD,
        name: 'Old trip',
        left: true,
        paid: 12.5,
        consumed: 6.25,
        snapshotId: SNAP_OLD,
        balance: -12.3,
        balanceSettled: false,
      },
    ])
    expect(res.monthly).toEqual([['2026-02', 50]])
  })

  it('keeps all live groups (even 0/0) and all departed rows unfiltered in order', () => {
    const mar2026 = { start: new Date(2026, 2, 1), end: new Date(2026, 3, 1) }
    const res = accountStatsForRange(makeB5AccountPayload(), mar2026)

    expect(res.paid).toBe(0)
    expect(res.consumed).toBe(450)
    expect(res.byGroup).toEqual([
      { id: G_FLAT, name: 'Flat', left: false, paid: 0, consumed: 450 },
      { id: G_ME, name: 'Me', left: false, paid: 0, consumed: 0 },
      {
        id: G_OLD,
        name: 'Old trip',
        left: true,
        paid: 0,
        consumed: 0,
        snapshotId: SNAP_OLD,
        balance: -12.3,
        balanceSettled: false,
      },
    ])
  })

  it('scopes departed groups monthly totals to the selected range (Behaviour change #8)', () => {
    const payload = makeB5AccountPayload()
    payload.departed[0].days.unshift({
      day: '2025-11-10',
      paid: 4000,
      consumed: 2000,
      categories: { groceries: 2000 },
    })

    const year2026 = accountStatsForRange(payload, YEAR_2026)
    const months = year2026.monthly.map(([m]) => m)
    expect(months).not.toContain('2025-11')
    expect(year2026.monthly).toContainEqual(['2026-02', 50])

    const allTime = accountStatsForRange(payload, ALL_RANGE)
    expect(allTime.monthly).toContainEqual(['2025-11', 40])
  })

  it('includes negative paid amounts in monthly (Behaviour change #4)', () => {
    const payload = {
      version: 1,
      time_zone: 'UTC',
      groups: [{ id: G_FLAT, name: 'Flat', is_personal: false, member_id: M_A, balance: 0 }],
      categories: [],
      days: [
        { day: '2026-01-10', group_id: G_FLAT, paid: -1500, consumed: -500, categories: {} },
        { day: '2026-02-01', group_id: G_FLAT, paid: 2000, consumed: 1000, categories: {} },
        { day: '2026-02-02', group_id: G_FLAT, paid: -500, consumed: -250, categories: {} },
      ],
      departed: [],
    }

    const res = accountStatsForRange(payload, YEAR_2026)
    expect(res.paid).toBe(0)
    expect(res.monthly).toEqual([
      ['2026-02', 15],
      ['2026-01', -15],
    ])
  })

  it('handles an empty or null payload cleanly', () => {
    const empty = { groups: [], categories: [], days: [], departed: [] }
    const expected = { paid: 0, consumed: 0, byGroup: [], categories: {}, monthly: [] }
    expect(accountStatsForRange(empty, ALL_RANGE)).toEqual(expected)
    expect(accountStatsForRange(null, FEB_2026)).toEqual(expected)
  })

  it('avoids float drift when summing live and departed cent values', () => {
    const payload = {
      version: 1,
      time_zone: 'UTC',
      groups: [{ id: G_FLAT, name: 'Flat', is_personal: false, member_id: M_A, balance: 0 }],
      categories: [{ key: 'snacks', name: 'Snacks', color: 'amber' }],
      days: [
        { day: '2026-02-01', group_id: G_FLAT, paid: 10, consumed: 10, categories: { snacks: 10 } },
      ],
      departed: [
        {
          snapshot_id: SNAP_OLD,
          group_id: G_OLD,
          group_name: 'Old',
          left_at: '2026-02-10T00:00:00Z',
          balance: 0,
          balance_settled: true,
          days: [{ day: '2026-02-02', paid: 20, consumed: 20, categories: { snacks: 20 } }],
        },
      ],
    }

    const res = accountStatsForRange(payload, FEB_2026)
    expect(res.paid).toBe(0.3)
    expect(res.consumed).toBe(0.3)
    expect(res.categories.snacks.amount).toBe(0.3)
  })

  it('does not mutate the input payload', () => {
    const payload = makeB5AccountPayload()
    const snapshot = JSON.stringify(payload)
    accountStatsForRange(payload, FEB_2026)
    accountStatsForRange(payload, ALL_RANGE)
    expect(JSON.stringify(payload)).toBe(snapshot)
  })
})

describe('overallBalance', () => {
  it('reproduces B5 overall balance (-390.13)', () => {
    expect(overallBalance(makeB5AccountPayload())).toBe(-390.13)
  })

  it('excludes settled departed snapshots and includes positive and negative unsettled ones', () => {
    const payload = {
      version: 1,
      time_zone: 'UTC',
      groups: [
        { id: G_FLAT, name: 'Flat', is_personal: false, member_id: M_A, balance: 1000 },
        { id: G_ME, name: 'Me', is_personal: true, member_id: M_A_ME, balance: -250 },
      ],
      categories: [],
      days: [],
      departed: [
        {
          snapshot_id: 's1',
          group_id: 'g1',
          group_name: 'Settled',
          left_at: '2026-01-01T00:00:00Z',
          balance: 99999,
          balance_settled: true,
          days: [],
        },
        {
          snapshot_id: 's2',
          group_id: 'g2',
          group_name: 'Owed to me',
          left_at: '2026-01-02T00:00:00Z',
          balance: 510,
          balance_settled: false,
          days: [],
        },
        {
          snapshot_id: 's3',
          group_id: 'g3',
          group_name: 'I owe',
          left_at: '2026-01-03T00:00:00Z',
          balance: -240,
          balance_settled: false,
          days: [],
        },
      ],
    }

    // 1000 - 250 + 510 - 240 = 1020 cents = 10.2
    expect(overallBalance(payload)).toBe(10.2)
  })

  it('returns 0 for empty or null payload and avoids float drift', () => {
    expect(overallBalance(null)).toBe(0)
    expect(overallBalance({ groups: [], departed: [] })).toBe(0)
    expect(
      overallBalance({
        groups: [{ id: G_FLAT, balance: 10 }],
        departed: [{ snapshot_id: 's1', balance: 20, balance_settled: false }],
      })
    ).toBe(0.3)
  })
})

describe('makeSpendForRangeFromPayload', () => {
  it('works across multiple week, month and all ranges combining live and departed days', () => {
    const spendForRange = makeSpendForRangeFromPayload(makeB5AccountPayload())

    // Week 1 of Feb 2026 (Mon Feb 2 – Mon Feb 9): only departed 2026-02-03 groceries 6.25
    expect(
      spendForRange({ start: new Date(2026, 1, 2), end: new Date(2026, 1, 9) })
    ).toEqual({
      groceries: { name: 'Groceries', amount: 6.25 },
    })

    // Full Feb 2026: live Flat (2.83 + 10 uncat) + live Me (2.50) + departed Old trip (6.25)
    expect(spendForRange(FEB_2026)).toEqual({
      groceries: { name: 'Groceries', amount: 11.58 },
      uncategorized: { name: 'Uncategorized', amount: 10 },
    })

    // March 2026: only Rent 450
    expect(spendForRange({ start: new Date(2026, 2, 1), end: new Date(2026, 3, 1) })).toEqual({
      rent: { name: 'Rent', amount: 450 },
    })

    // All time: combines Feb + Mar
    expect(spendForRange(ALL_RANGE)).toEqual({
      groceries: { name: 'Groceries', amount: 11.58 },
      uncategorized: { name: 'Uncategorized', amount: 10 },
      rent: { name: 'Rent', amount: 450 },
    })

    // Empty month (Jan 2026 only has old-format departed day with categories: {})
    expect(spendForRange({ start: new Date(2026, 0, 1), end: new Date(2026, 1, 1) })).toEqual({})
  })

  it('returns empty object safely when given null or empty payload', () => {
    expect(makeSpendForRangeFromPayload(null)(ALL_RANGE)).toEqual({})
    expect(
      makeSpendForRangeFromPayload({ groups: [], categories: [], days: [], departed: [] })(FEB_2026)
    ).toEqual({})
  })
})
