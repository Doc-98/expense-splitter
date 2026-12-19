import { describe, expect, it } from 'vitest'
import {
  accountStatsForRange,
  dayInRange,
  groupStatsForRange,
  makeSpendForRangeFromPayload,
  overallBalance,
} from './statsPayload'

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
})
