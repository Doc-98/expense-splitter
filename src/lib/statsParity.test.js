// JS side of the SQL-vs-JS parity check for the stats RPCs (get_group_stats,
// get_account_stats — docs/brief/stats-rpcs.md).
//
// One input fixture (supabase/db-checks/fixtures/stats-parity.json), one
// golden output (stats-parity.expected.json), two independent producers:
// this file builds every expected payload from the fixture using ONLY the
// existing client-side money maths (settlement.js, categoryStats.js,
// accountStatsMath.js, categories.js), under each case's time zone, and
// compares it to the golden file; `bash supabase/db-checks/run-local.sh` runs
// the RPCs themselves over the same fixture and compares to the same golden
// file. Rewrite the golden after an intended change with
//   UPDATE_STATS_GOLDEN=1 npx vitest run src/lib/statsParity.test.js
//
// This file runs in its own vitest project on the `forks` pool (see
// vitest.config.js): process.env.TZ only changes the zone in a real process.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { toDateInputValue } from './billDate'
import { mergeCategoriesByName } from './categories'
import { computeMyCategorySpend, computeCategoryTotals, computeDailyTotalsForGroup } from './categoryStats'
import { computeBalances, computeDailyTotalsForUser, computeSpendingTotals } from './settlement'
import { totalsByBill } from './accountStatsMath'
import { filterByDateRange } from './timeRange'
import { groupStatsForRange, overallBalance } from './statsPayload'
import { roundCents } from './money'

// categories.js pulls in the Supabase client, which needs env vars a pure maths test doesn't have.
vi.mock('../supabaseClient', () => ({ supabase: {} }))

// vitest runs from the repo root (vitest.config.js lives there).
const FIXTURE_DIR = path.resolve(process.cwd(), 'supabase/db-checks/fixtures')
const FIXTURE_FILE = path.join(FIXTURE_DIR, 'stats-parity.json')
const GOLDEN_FILE = path.join(FIXTURE_DIR, 'stats-parity.expected.json')
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const fixture = readJson(FIXTURE_FILE)
const UPDATE = process.env.UPDATE_STATS_GOLDEN === '1'

// ---------------------------------------------------------------- helpers

const cents = (euros) => Math.round(euros * 100)
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
// Timestamps leave Postgres as 'YYYY-MM-DDTHH:MM:SS+00:00'; the fixture only
// uses whole seconds.
const isoUtc = (ts) => new Date(ts).toISOString().replace('.000Z', '+00:00')
const mapValues = (obj, fn) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fn(v)]))

// One group's rows in the shapes the existing functions take (the same
// derivation deriveBillsItemsShares() does from get_group_bills' nesting;
// "user_id" in those shapes is the group_members.id).
function groupSlice(groupId) {
  const payersByBill = Map.groupBy(fixture.bill_payers, (p) => p.bill_id)
  const bills = fixture.bills
    .filter((b) => b.group_id === groupId)
    .map((b) => ({ ...b, payers: (payersByBill.get(b.id) || []).map((p) => ({ member_id: p.member_id, amount: p.amount })) }))
  const billIds = new Set(bills.map((b) => b.id))
  const items = fixture.items
    .filter((i) => billIds.has(i.bill_id))
    .map((i) => ({ id: i.id, bill_id: i.bill_id, total_price: i.total_price, category_id: i.category_id }))
  const itemIds = new Set(items.map((i) => i.id))
  const itemShares = fixture.item_shares
    .filter((s) => itemIds.has(s.item_id))
    .map((s) => ({ item_id: s.item_id, user_id: s.member_id, shares: s.shares }))
  const payments = fixture.payments
    .filter((p) => p.group_id === groupId)
    .map((p) => ({ from_user: p.from_member, to_user: p.to_member, amount: p.amount }))
  return { bills, items, itemShares, payments }
}

const membersOf = (groupId) => fixture.group_members.filter((m) => m.group_id === groupId)

// ----------------------------------------------------------- get_group_stats

function groupStats(testCase) {
  const { target_group_id: groupId, time_zone: timeZone } = testCase.args
  const caller = fixture.group_members.find(
    (m) => m.group_id === groupId && m.user_id === testCase.as_user && m.active,
  )
  if (!caller) return null

  const { bills, items, itemShares } = groupSlice(groupId)
  const groupDaily = computeDailyTotalsForGroup({ bills, items })
  const billTotals = totalsByBill(items)
  const memberDaily = membersOf(groupId).map((m) => [m.id, computeDailyTotalsForUser(m.id, { bills, items, itemShares })])
  const billsByDay = Map.groupBy(bills, (b) => toDateInputValue(b.created_at))

  const days = [...billsByDay.keys()].sort().map((day) => {
    const dayBills = billsByDay.get(day)
    const members = {}
    for (const [memberId, daily] of memberDaily) {
      if (daily[day]) members[memberId] = { paid: cents(daily[day].paid), consumed: cents(daily[day].consumed) }
    }
    const topBills = dayBills
      .map((b) => ({ bill: b, total: cents(billTotals.get(b.id) || 0) }))
      .sort((x, y) => y.total - x.total || Date.parse(y.bill.created_at) - Date.parse(x.bill.created_at) || cmp(y.bill.id, x.bill.id))
      .slice(0, 5)
      .map(({ bill, total }) => ({
        id: bill.id,
        title: bill.title,
        created_at: isoUtc(bill.created_at),
        total,
        payer_ids: bill.payers.length > 0 ? bill.payers.map((p) => p.member_id).sort(cmp) : bill.paid_by ? [bill.paid_by] : [],
      }))
    return {
      day,
      bill_count: dayBills.length,
      total: cents(groupDaily[day]?.total || 0),
      categories: mapValues(groupDaily[day]?.categories || {}, cents),
      members,
      top_bills: topBills,
    }
  })
  const group = fixture.groups.find((g) => g.id === groupId)
  return { version: 1, time_zone: timeZone, currency_code: group?.currency_code || 'EUR', days }
}

// --------------------------------------------------------- get_account_stats

const keyOf = (name) => name.trim().toLowerCase()

function accountStats(testCase) {
  const timeZone = testCase.args.time_zone
  const me = testCase.as_user
  const myRows = fixture.group_members.filter((m) => m.user_id === me && m.active)
  const liveGroups = myRows
    .map((m) => ({ group: fixture.groups.find((g) => g.id === m.group_id), memberId: m.id }))
    .sort((x, y) => cmp(x.group.name.toLowerCase(), y.group.name.toLowerCase()) || cmp(x.group.id, y.group.id))
  const liveIds = new Set(liveGroups.map((g) => g.group.id))

  const groups = []
  const days = []
  for (const { group, memberId } of liveGroups) {
    const slice = groupSlice(group.id)
    const balances = computeBalances(slice)
    groups.push({
      id: group.id,
      name: group.name,
      is_personal: group.is_personal,
      currency_code: group.currency_code || 'EUR',
      member_id: memberId,
      balance: cents(balances[memberId] || 0),
    })

    const categoryNameById = new Map(fixture.categories.filter((c) => c.group_id === group.id).map((c) => [c.id, c.name]))
    const daily = computeDailyTotalsForUser(memberId, slice)
    const billsByDay = Map.groupBy(slice.bills, (b) => toDateInputValue(b.created_at))
    for (const day of Object.keys(daily)) {
      const dayBills = billsByDay.get(day) || []
      const dayBillIds = new Set(dayBills.map((b) => b.id))
      const dayItems = slice.items.filter((i) => dayBillIds.has(i.bill_id))
      const dayItemIds = new Set(dayItems.map((i) => i.id))
      const spend = computeMyCategorySpend({
        bills: dayBills,
        items: dayItems,
        itemShares: slice.itemShares.filter((s) => dayItemIds.has(s.item_id)),
        myParticipantIds: new Set([memberId]),
        categoryNameById,
      })
      days.push({
        day,
        group_id: group.id,
        paid: cents(daily[day].paid),
        consumed: cents(daily[day].consumed),
        categories: mapValues(spend, (v) => cents(v.amount)),
      })
    }
  }
  days.sort((x, y) => cmp(x.day, y.day) || cmp(x.group_id, y.group_id))

  // Snapshot days are stored as euros; they go out as cents, with category
  // keys lowercased and trimmed (keys that collide are summed).
  const departedSnapshots = fixture.departure_snapshots
    .filter((s) => s.user_id === me && !liveIds.has(s.group_id))
    .sort((x, y) => Date.parse(x.left_at) - Date.parse(y.left_at) || cmp(x.id, y.id))
  const departed = departedSnapshots.map((s) => ({
    snapshot_id: s.id,
    group_id: s.group_id,
    group_name: s.group_name,
    currency_code: s.currency_code || 'EUR',
    left_at: isoUtc(s.left_at),
    balance: cents(s.balance),
    balance_settled: s.balance_settled,
    days: Object.keys(s.daily_totals)
      .sort()
      .map((day) => {
        const stored = s.daily_totals[day]
        const categories = {}
        for (const [rawName, amount] of Object.entries(stored.categories || {})) {
          categories[keyOf(rawName)] = (categories[keyOf(rawName)] || 0) + cents(amount)
        }
        return { day, paid: cents(stored.paid), consumed: cents(stored.consumed), categories }
      }),
  }))

  // Colours and display names: the caller's live categories, oldest first
  // (the first spelling of a key wins, as mergeCategoriesByName does); a key
  // only found in snapshots takes the snapshot's own trimmed name.
  const liveCategories = fixture.categories
    .filter((c) => liveIds.has(c.group_id))
    .sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at) || cmp(x.id, y.id))
  const known = new Map(mergeCategoriesByName(liveCategories).map((c) => [keyOf(c.name), { name: c.name, color: c.color ?? null }]))
  for (const s of departedSnapshots) {
    for (const day of Object.keys(s.daily_totals).sort()) {
      for (const rawName of Object.keys(s.daily_totals[day].categories || {}).sort(cmp)) {
        if (!known.has(keyOf(rawName))) known.set(keyOf(rawName), { name: rawName.trim(), color: null })
      }
    }
  }
  const used = new Set(known.keys())
  for (const d of days) for (const key of Object.keys(d.categories)) used.add(key)
  for (const s of departed) for (const d of s.days) for (const key of Object.keys(d.categories)) used.add(key)
  const categories = [...used]
    .sort(cmp)
    .map((key) => (key === 'uncategorized' ? { key, name: 'Uncategorized', color: null } : { key, name: known.get(key).name, color: known.get(key).color }))

  return { version: 1, time_zone: timeZone, groups, categories, days, departed }
}

function referencePayload(testCase) {
  return testCase.fn === 'get_group_stats' ? groupStats(testCase) : accountStats(testCase)
}

// ------------------------------------------------------------- the tests

const ORIGINAL_TZ = process.env.TZ
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ
  else process.env.TZ = ORIGINAL_TZ
})

// 23:30 UTC on the last day of January: the 1st in Rome, still the 31st west of Greenwich.
const ZONE_PROBE = { 'Europe/Rome': 1, 'America/Los_Angeles': 31, UTC: 31 }
function useTimeZone(zone) {
  process.env.TZ = zone
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone)
  expect(new Date('2026-01-31T23:30:00Z').getDate()).toBe(ZONE_PROBE[zone])
}

const computed = {}
const goldenExists = fs.existsSync(GOLDEN_FILE)
const golden = goldenExists ? readJson(GOLDEN_FILE) : {}

describe('stats parity: fixture shape', () => {
  it('has unique case names and zones the probe knows', () => {
    const names = fixture.cases.map((c) => c.name)
    expect(new Set(names).size).toBe(names.length)
    for (const c of fixture.cases) expect(Object.keys(ZONE_PROBE)).toContain(c.args.time_zone)
  })

  it('uses whole-second UTC timestamps (the payloads echo them verbatim)', () => {
    for (const row of [...fixture.bills, ...fixture.departure_snapshots]) {
      const ts = row.created_at ?? row.left_at
      expect(ts).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
    }
    for (const s of fixture.departure_snapshots) expect(s.left_at).toMatch(/Z$/)
  })

  it('keeps clear of the rules the pending DB-hardening migration adds', () => {
    expect(fixture.item_shares.every((s) => s.shares > 0)).toBe(true)
    expect(fixture.payments.every((p) => p.amount > 0 && p.from_member !== p.to_member)).toBe(true)
    const names = [...fixture.groups, ...fixture.categories].map((x) => x.name)
    expect(names.every((n) => n.trim() !== '')).toBe(true)
    expect(fixture.group_members.every((m) => m.display_name === null || m.display_name.trim() !== '')).toBe(true)
    const personalOwners = fixture.groups.filter((g) => g.is_personal).map((g) => g.created_by)
    expect(new Set(personalOwners).size).toBe(personalOwners.length)
  })

  it('does not put a half cent in any balance a case reports (computeBalances keeps the old rounding)', () => {
    for (const g of fixture.groups) {
      const slice = groupSlice(g.id)
      for (const m of membersOf(g.id)) {
        let raw = 0
        const itemsByBill = Map.groupBy(slice.items, (i) => i.bill_id)
        for (const b of slice.bills) {
          const total = (itemsByBill.get(b.id) || []).reduce((s, i) => s + i.total_price, 0)
          if (b.payers.length > 0) raw += b.payers.filter((p) => p.member_id === m.id).reduce((s, p) => s + p.amount, 0)
          else if (b.paid_by === m.id) raw += total
        }
        const sharesByItem = Map.groupBy(slice.itemShares, (s) => s.item_id)
        for (const i of slice.items) {
          const shares = sharesByItem.get(i.id) || []
          const sum = shares.reduce((s, x) => s + x.shares, 0)
          const mine = shares.find((s) => s.user_id === m.id)
          if (sum > 0 && mine) raw -= (i.total_price * mine.shares) / sum
        }
        for (const p of slice.payments) raw += (p.from_user === m.id ? p.amount : 0) - (p.to_user === m.id ? p.amount : 0)
        const distanceFromHalfCent = Math.abs((Math.abs(raw) * 100) % 1 - 0.5)
        expect(distanceFromHalfCent).toBeGreaterThan(1e-3)
      }
    }
  })
})

describe('stats parity: JS reference equals the golden file', () => {
  for (const testCase of fixture.cases) {
    it(testCase.name, () => {
      useTimeZone(testCase.args.time_zone)
      const payload = referencePayload(testCase)
      computed[testCase.name] = payload
      if (UPDATE) return
      expect(goldenExists, 'golden file is missing: run with UPDATE_STATS_GOLDEN=1').toBe(true)
      expect(golden).toHaveProperty([testCase.name])
      expect(payload).toEqual(golden[testCase.name])
    })
  }

  it('golden has no cases the fixture lacks', () => {
    if (UPDATE) return
    expect(Object.keys(golden).sort()).toEqual(fixture.cases.map((c) => c.name).sort())
  })

  it('rewrites the golden file when UPDATE_STATS_GOLDEN=1', () => {
    if (!UPDATE) return
    const next = Object.fromEntries(fixture.cases.map((c) => [c.name, computed[c.name]]))
    fs.writeFileSync(GOLDEN_FILE, JSON.stringify(next, null, 2) + '\n')
  })
})

// ----------------------------------------- the brief's worked example (B5)
// Written out by hand from the brief, against the golden file: if the golden
// ever drifts from these, one of the two producers is wrong.

describe('stats parity: worked example B5', () => {
  const read = () => readJson(GOLDEN_FILE)
  const bill = (title) => fixture.bills.find((b) => b.title === title).id
  const cat = (name) => fixture.categories.find((c) => c.name === name).id
  const member = (groupName, userN) => {
    const g = fixture.groups.find((x) => x.name === groupName).id
    return fixture.group_members.find((m) => m.group_id === g && m.user_id === userN).id
  }
  const guest = (name) => fixture.group_members.find((m) => m.display_name === name).id
  const [ua, ub, uc] = fixture.users.slice(0, 3).map((u) => u.id)
  const flatId = fixture.groups.find((g) => g.name === 'Flat').id
  const meId = fixture.groups.find((g) => g.name === 'Me').id
  const oldTripId = fixture.groups.find((g) => g.name === 'Old trip').id
  const A = member('Flat', ua)
  const B = member('Flat', ub)
  const Gi = guest('Gi')
  const C = member('Flat', uc)

  it('group stats for Flat in Rome', () => {
    expect(read()['group_stats:flat:rome']).toEqual({
      version: 1,
      time_zone: 'Europe/Rome',
      currency_code: 'EUR',
      days: [
        {
          day: '2026-02-01',
          bill_count: 2,
          total: 4500,
          categories: { [cat('Groceries')]: 900, [cat('Household')]: 600, uncategorized: 3000 },
          members: {
            [A]: { paid: 3500, consumed: 1283 },
            [B]: { paid: 1000, consumed: 1683 },
            [Gi]: { paid: 0, consumed: 533 },
            [C]: { paid: 0, consumed: 1000 },
          },
          top_bills: [
            { id: bill('Dinner'), title: 'Dinner', created_at: '2026-02-01T19:00:00+00:00', total: 3000, payer_ids: [A, B] },
            { id: bill('Supermarket'), title: 'Supermarket', created_at: '2026-01-31T23:30:00+00:00', total: 1500, payer_ids: [A] },
          ],
        },
        {
          day: '2026-02-10',
          bill_count: 1,
          total: 0,
          categories: {},
          members: { [Gi]: { paid: 0, consumed: 0 } },
          top_bills: [{ id: bill('Empty'), title: 'Empty', created_at: '2026-02-10T10:00:00+00:00', total: 0, payer_ids: [Gi] }],
        },
        {
          day: '2026-03-01',
          bill_count: 1,
          total: 90000,
          categories: { [cat('Rent')]: 90000 },
          members: { [A]: { paid: 0, consumed: 45000 }, [B]: { paid: 90000, consumed: 45000 } },
          top_bills: [{ id: bill('Rent'), title: 'Rent', created_at: '2026-02-28T23:30:00+00:00', total: 90000, payer_ids: [B] }],
        },
      ],
    })
  })

  it('Flat in Los Angeles moves Supermarket and Rent a day earlier', () => {
    const payload = read()['group_stats:flat:la']
    expect(payload.days.map((d) => d.day)).toEqual(['2026-01-31', '2026-02-01', '2026-02-10', '2026-02-28'])
    expect(payload.days[0].top_bills.map((b) => b.title)).toEqual(['Supermarket'])
    expect(payload.days[1].top_bills.map((b) => b.title)).toEqual(['Dinner'])
    expect(payload.days[3].top_bills.map((b) => b.title)).toEqual(['Rent'])
  })

  it('the month of February 2026 adds up to the brief\'s Group Stats figures', () => {
    const feb = read()['group_stats:flat:rome'].days.filter((d) => d.day.startsWith('2026-02'))
    const total = feb.reduce((s, d) => s + d.total, 0)
    const billCount = feb.reduce((s, d) => s + d.bill_count, 0)
    expect([total, billCount, total / billCount]).toEqual([4500, 3, 1500])
    const sum = (id, field) => feb.reduce((s, d) => s + (d.members[id]?.[field] || 0), 0)
    expect([sum(A, 'paid'), sum(A, 'consumed')]).toEqual([3500, 1283])
    expect([sum(B, 'paid'), sum(B, 'consumed')]).toEqual([1000, 1683])
    expect([sum(Gi, 'paid'), sum(Gi, 'consumed')]).toEqual([0, 533])
    expect([sum(C, 'paid'), sum(C, 'consumed')]).toEqual([0, 1000])
    const byCategory = (key) => feb.reduce((s, d) => s + (d.categories[key] || 0), 0)
    expect([byCategory('uncategorized'), byCategory(cat('Groceries')), byCategory(cat('Household'))]).toEqual([3000, 900, 600])
  })

  it('account stats for Ua in Rome', () => {
    const payload = read()['account_stats:a:rome']
    expect(payload.groups.filter((g) => [flatId, meId].includes(g.id))).toEqual([
      { id: flatId, name: 'Flat', is_personal: false, currency_code: 'EUR', member_id: A, balance: -37783 },
      { id: meId, name: 'Me', is_personal: true, currency_code: 'EUR', member_id: member('Me', ua), balance: 0 },
    ])
    const flatAndMe = payload.days.filter((d) => [flatId, meId].includes(d.group_id) && d.day <= '2026-03-01')
    expect(flatAndMe).toEqual([
      { day: '2026-02-01', group_id: flatId, paid: 3500, consumed: 1283, categories: { groceries: 283, uncategorized: 1000 } },
      { day: '2026-02-01', group_id: meId, paid: 250, consumed: 250, categories: { groceries: 250 } },
      { day: '2026-03-01', group_id: flatId, paid: 0, consumed: 45000, categories: { rent: 45000 } },
    ])
    const oldTrip = payload.departed.find((d) => d.group_id === oldTripId)
    expect(oldTrip).toEqual({
      snapshot_id: fixture.departure_snapshots[0].id,
      group_id: oldTripId,
      group_name: 'Old trip',
      currency_code: 'EUR',
      left_at: '2026-02-20T10:00:00+00:00',
      balance: -1230,
      balance_settled: false,
      days: [
        { day: '2026-01-15', paid: 0, consumed: 400, categories: {} },
        { day: '2026-02-03', paid: 1250, consumed: 625, categories: { groceries: 625 } },
      ],
    })
    expect(payload.categories.find((c) => c.key === 'groceries')).toEqual({ key: 'groceries', name: 'Groceries', color: 'teal' })
  })

  it('February 2026 on Your Stats adds up to the brief\'s figures', () => {
    const payload = read()['account_stats:a:rome']
    const feb = (d) => d.day.startsWith('2026-02')
    const days = [...payload.days.filter((d) => [flatId, meId].includes(d.group_id)), ...payload.departed.filter((d) => d.group_id === oldTripId).flatMap((d) => d.days)].filter(feb)
    const sum = (field) => days.reduce((s, d) => s + d[field], 0)
    expect([sum('paid'), sum('consumed')]).toEqual([5000, 2158])
    const categoryTotal = (key) => days.reduce((s, d) => s + (d.categories[key] || 0), 0)
    expect([categoryTotal('groceries'), categoryTotal('uncategorized')]).toEqual([1158, 1000])
    const flatOnly = payload.days.filter((d) => d.group_id === flatId && feb(d))
    expect([flatOnly.reduce((s, d) => s + d.paid, 0), flatOnly.reduce((s, d) => s + d.consumed, 0)]).toEqual([3500, 1283])
    // "overall balance (now)": live balances of Flat and Me plus the unsettled Old trip.
    const overall = payload.groups.filter((g) => [flatId, meId].includes(g.id)).reduce((s, g) => s + g.balance, 0) + payload.departed.find((d) => d.group_id === oldTripId).balance
    expect(overall).toBe(-39013)
  })

  it('Uc, who left Flat, sees no Flat bills; Ue and the left member get null from group stats', () => {
    const uc3 = read()['account_stats:c:rome']
    expect(uc3.groups).toEqual([])
    expect(uc3.days).toEqual([])
    expect(uc3.departed.map((d) => d.group_name)).toEqual(['Flat'])
    expect(read()['group_stats:flat:inactive-caller']).toBeNull()
    expect(read()['group_stats:flat:non-member']).toBeNull()
    expect(read()['group_stats:nonexistent']).toBeNull()
  })
})

// ------------------------------------------- the edge cases, spot-checked

describe('stats parity: edge cases land where the brief says', () => {
  const read = () => readJson(GOLDEN_FILE)
  const cat = (name) => fixture.categories.find((c) => c.name === name).id
  const bill = (title) => fixture.bills.find((b) => b.title === title).id
  const memberOf = (groupName, userIdx) => {
    const g = fixture.groups.find((x) => x.name === groupName).id
    return fixture.group_members.find((m) => m.group_id === g && m.user_id === fixture.users[userIdx].id).id
  }
  const day = (payload, d) => payload.days.find((x) => x.day === d)

  it('rounds exact half cents away from zero and per day, not per item', () => {
    const rounds = read()['account_stats:a:utc'].days.filter((d) => d.group_id === fixture.groups.find((g) => g.name === 'Rounds').id)
    const byDay = Object.fromEntries(rounds.map((d) => [d.day, d]))
    expect(byDay['2026-05-01'].consumed).toBe(333) // 10.00 / 3
    expect(byDay['2026-05-02'].consumed).toBe(101) // 2.01 / 2 = 1.005
    expect(byDay['2026-05-03'].consumed).toBe(-1) // -0.01 / 2 = -0.005
    expect(byDay['2026-05-04'].consumed).toBe(30) // 7 x 0.10/3 + 3 x 0.07/3 = 0.2333 + 0.07, not 7 x 0.03 + 3 x 0.02
    expect(byDay['2026-05-05'].consumed).toBe(1) // two 0.005 portions
    expect(byDay['2026-05-05'].categories).toEqual({ treats: 1, uncategorized: 1 }) // rounded per key
  })

  it('credits payer rows over paid_by, and skips items nobody shares', () => {
    const mix = read()['group_stats:mix:rome']
    const ma = memberOf('Mix', 0)
    const mb = memberOf('Mix', 1)
    const mg = fixture.group_members.find((m) => m.display_name === 'Mg').id
    const both = day(mix, '2026-04-02')
    expect(both.members[mb].paid).toBe(1200)
    expect(both.members[mg].paid).toBe(800)
    expect(both.members[ma].paid).toBe(0) // paid_by is ignored when payer rows exist
    expect(both.top_bills[0].payer_ids).toEqual([mb, mg].sort())
    const noShares = day(mix, '2026-04-04')
    expect(noShares.total).toBe(1200)
    expect(noShares.categories).toEqual({ [cat(' Fun ')]: 900, uncategorized: 300 })
    expect(noShares.members[ma].consumed).toBe(150)
  })

  it('counts itemless bills, bills nobody paid, negative bills, and multi-payer refunds', () => {
    const mix = read()['group_stats:mix:rome']
    const ma = memberOf('Mix', 0)
    const mb = memberOf('Mix', 1)
    expect(day(mix, '2026-04-05')).toMatchObject({ bill_count: 1, total: 0, categories: {}, members: { [mb]: { paid: 0, consumed: 0 } } })
    expect(day(mix, '2026-04-06').top_bills[0].payer_ids).toEqual([])
    expect(day(mix, '2026-04-06').categories).toEqual({ [cat('Food')]: 450 })
    expect(day(mix, '2026-04-03')).toMatchObject({ total: -800, members: { [mb]: { paid: -800, consumed: -400 } } })
    expect(day(mix, '2026-04-07').categories).toEqual({ uncategorized: 600 })
    expect(day(mix, '2026-04-10')).toMatchObject({
      bill_count: 1,
      total: -1000,
      categories: { uncategorized: -1000 },
      members: {
        [ma]: { paid: -600, consumed: -500 },
        [mb]: { paid: -400, consumed: -500 },
      },
    })
  })

  it('keeps five bills per day, ordered by total, then created_at, then id', () => {
    const busy = day(read()['group_stats:busy:rome'], '2026-05-04')
    expect(busy.bill_count).toBe(7)
    expect(busy.top_bills.map((b) => b.title)).toEqual(['T5', 'T4', 'T3', 'T2', 'T1'])
    expect(bill('T4') > bill('T3')).toBe(true)
  })

  it('shows inactive and guest members in group stats, but only live groups in account stats', () => {
    const mix = day(read()['group_stats:mix:rome'], '2026-04-08')
    expect(Object.keys(mix.members)).toHaveLength(4)
    const ud = read()['account_stats:d:rome']
    expect(ud.groups.map((g) => g.name)).toEqual(['Return', 'Rounds'])
    expect(ud.departed.map((d) => d.group_name)).toEqual(['Old trip', 'Gone']) // the Return snapshot is ignored
    expect(JSON.stringify(ud)).not.toContain('stale')
  })

  it('names categories by the oldest live spelling, else by the earliest snapshot', () => {
    const ua = read()['account_stats:a:rome'].categories
    expect(ua.find((c) => c.key === 'fun')).toEqual({ key: 'fun', name: 'Fun', color: null })
    expect(ua.find((c) => c.key === 'treats')).toEqual({ key: 'treats', name: 'Treats', color: 'pink' }) // same created_at as Clock's 'treats': lower id wins
    expect(ua.find((c) => c.key === 'uncategorized')).toEqual({ key: 'uncategorized', name: 'Uncategorized', color: null })
    const ud = read()['account_stats:d:rome'].categories
    expect(ud.find((c) => c.key === 'dining')).toEqual({ key: 'dining', name: 'Dining', color: null })
    expect(ud.find((c) => c.key === 'groceries')).toEqual({ key: 'groceries', name: 'groceries', color: null })
    const collided = read()['account_stats:d:rome'].departed[0].days.find((d) => d.day === '2026-02-03')
    expect(collided.categories).toEqual({ groceries: 583, dining: 250 })
  })

  it('moves bills across midnight with the time zone, including DST days', () => {
    const clock = (zone) => read()[`group_stats:clock:${zone}`].days.map((d) => d.day)
    expect(clock('rome')).toContain('2026-01-01') // 2025-12-31T23:30Z
    expect(clock('utc')).not.toContain('2026-01-01')
    expect(clock('rome')).toContain('2027-01-01')
    const rome = read()['group_stats:clock:rome']
    expect(day(rome, '2026-03-29').bill_count).toBe(3) // 23:30Z the day before, 00:30Z and 01:30Z (clocks spring forward at 01:00Z)
    expect(day(rome, '2026-10-25').bill_count).toBe(4) // 22:30Z the day before .. 22:30Z (clocks fall back at 01:00Z); 23:30Z is the 26th
    expect(day(rome, '2026-10-26').bill_count).toBe(1)
    const la = read()['group_stats:clock:la']
    expect(day(la, '2026-03-07').bill_count).toBe(1) // 07:30Z, before the 10:00Z spring-forward
    expect(day(la, '2026-03-08').bill_count).toBe(1)
    expect(day(la, '2026-11-01').bill_count).toBe(2)
  })

  it('gives an account with nothing the empty payload, and never shows another account\'s bills', () => {
    const empty = { version: 1, time_zone: 'UTC', groups: [], categories: [], days: [], departed: [] }
    expect(read()['account_stats:f:utc']).toEqual(empty)
    const ue = read()['account_stats:e:rome']
    expect(ue.groups.map((g) => g.name)).toEqual(['Elsewhere'])
    expect(ue.days).toHaveLength(1)
    expect(read()['group_stats:gone:rome'].days).toEqual([])
  })
})

// ----------------------------------------- brief page-maths parity (TZ=UTC)
// Loops every group's UTC golden payload over every month of 2025-2026,
// Monday-start weekly windows across the fixture's span, and `all`, comparing
// groupStatsForRange() against legacy filterByDateRange + computeSpendingTotals
// + computeCategoryTotals (see docs/brief/stats-rpcs.md "Page parity").
describe('stats parity: golden page maths across all groups and ranges (TZ=UTC)', () => {
  it('matches legacy maths across every month (2025-2026), weekly windows, and all time for all 10 groups', () => {
    if (UPDATE) return
    useTimeZone('UTC')
    const goldenNow = readJson(GOLDEN_FILE)
    const utcCases = fixture.cases.filter((c) => c.fn === 'get_group_stats' && c.name.endsWith(':utc'))
    expect(utcCases).toHaveLength(10)

    const ranges = [{ label: 'all', start: null, end: null }]
    for (const year of [2025, 2026]) {
      for (let m = 0; m < 12; m++) {
        ranges.push({
          label: `${year}-${String(m + 1).padStart(2, '0')}`,
          start: new Date(year, m, 1),
          end: new Date(year, m + 1, 1),
        })
      }
    }
    // Monday-start weekly windows covering Dec 2025 through Jan 2027 (~58 weeks)
    let weekStart = new Date(2025, 11, 1) // Mon 2025-12-01
    const weekLimit = new Date(2027, 0, 11)
    while (weekStart < weekLimit) {
      const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7)
      ranges.push({ label: `week:${weekStart.toISOString().slice(0, 10)}`, start: weekStart, end: weekEnd })
      weekStart = weekEnd
    }

    for (const testCase of utcCases) {
      const groupId = testCase.args.target_group_id
      const isRounds = testCase.name === 'group_stats:rounds:utc'
      const payload = goldenNow[testCase.name]
      const slice = groupSlice(groupId)

      for (const range of ranges) {
        const fromPayload = groupStatsForRange(payload, range)
        const filtered =
          range.start || range.end
            ? filterByDateRange(slice.bills, slice.items, slice.itemShares, range.start, range.end)
            : { bills: slice.bills, items: slice.items, itemShares: slice.itemShares }
        const legacyTotals = computeSpendingTotals(filtered)
        const legacyCategories = computeCategoryTotals(filtered)

        expect(fromPayload.billCount, `${testCase.name} [${range.label}] billCount`).toBe(filtered.bills.length)
        expect(fromPayload.categories, `${testCase.name} [${range.label}] categories`).toEqual(legacyCategories)

        const memberIds = new Set([...Object.keys(legacyTotals), ...Object.keys(fromPayload.members)])
        for (const memberId of memberIds) {
          const got = fromPayload.members[memberId] || { paid: 0, consumed: 0 }
          const want = legacyTotals[memberId] || { paid: 0, consumed: 0 }
          expect(got.paid, `${testCase.name} [${range.label}] ${memberId} paid`).toBe(want.paid)
          if (isRounds) {
            // `rounds` deliberately places fractional splits on multiple days in the
            // same period, breaking the brief's precondition (docs/brief/stats-rpcs.md)
            // so once-per-day rounding can differ from once-per-period rounding by 1 cent.
            expect(Math.abs(got.consumed - want.consumed), `${testCase.name} [${range.label}] ${memberId} consumed`).toBeLessThanOrEqual(0.011)
          } else {
            expect(got.consumed, `${testCase.name} [${range.label}] ${memberId} consumed`).toBe(want.consumed)
          }
        }
      }
    }
  })

  it('matches overallBalance(payload) against independent legacy fixture balance maths for every user', () => {
    if (UPDATE) return
    const goldenNow = readJson(GOLDEN_FILE)
    for (const userKey of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const caseDef = fixture.cases.find((c) => c.name === `account_stats:${userKey}:utc`)
      const me = caseDef.as_user
      const payload = goldenNow[caseDef.name]

      const myActiveRows = fixture.group_members.filter((m) => m.user_id === me && m.active)
      const liveIds = new Set(myActiveRows.map((m) => m.group_id))
      let legacySum = 0
      for (const m of myActiveRows) {
        const balances = computeBalances(groupSlice(m.group_id))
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
})
