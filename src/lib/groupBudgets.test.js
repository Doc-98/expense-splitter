// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  deleteGroupBudget,
  fetchGroupBudgets,
  groupBudgetRows,
  groupBudgetTrackRecord,
  saveGroupBudget,
  setGroupBudgetsEnabled,
} from './groupBudgets'

const { calls, state } = vi.hoisted(() => ({
  calls: [],
  state: { result: { data: [], error: null } },
}))

// A chainable, thenable query builder that records every call made on it.
vi.mock('../supabaseClient', () => {
  const makeChain = (table) => {
    const chain = new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === 'then') return (res, rej) => Promise.resolve(state.result).then(res, rej)
          return (...args) => {
            calls.push({ kind: 'chain', table, method: prop, args })
            return chain
          }
        },
      }
    )
    return chain
  }
  return {
    supabase: {
      from: (table) => {
        calls.push({ kind: 'from', table })
        return makeChain(table)
      },
      rpc: (fn, args) => {
        calls.push({ kind: 'rpc', fn, args })
        return Promise.resolve(state.result)
      },
    },
  }
})

const CATEGORIES = [
  { id: 'c-food', name: 'Groceries', color: '#4B5E99' },
  { id: 'c-eat', name: 'Eating out', color: '#C86D2D' },
]

const BUDGETS = [
  { id: 'b1', group_id: 'g1', category_id: 'c-food', amount: '400.00' },
  { id: 'b2', group_id: 'g1', category_id: 'c-eat', amount: '120.00' },
]

beforeEach(() => {
  calls.length = 0
  state.result = { data: [], error: null }
})

describe('groupBudgetRows', () => {
  it('computes monthly and weekly group budget rows against total group spending, sorted by name', () => {
    const budgets = [
      ...BUDGETS,
      // Deleted/missing category is skipped cleanly
      { id: 'b3', group_id: 'g1', category_id: 'c-deleted', amount: '50.00' },
    ]
    const spend = { 'c-food': 450, 'c-eat': 80 }

    const monthly = groupBudgetRows(budgets, CATEGORIES, spend, 'month')
    expect(monthly.map((r) => r.name)).toEqual(['Eating out', 'Groceries'])
    expect(monthly[0]).toMatchObject({ key: 'c-eat', categoryId: 'c-eat', color: '#C86D2D', spent: 80, amount: 120, over: false })
    expect(monthly[1]).toMatchObject({ key: 'c-food', categoryId: 'c-food', color: '#4B5E99', spent: 450, amount: 400, over: true })

    const weekly = groupBudgetRows(budgets, CATEGORIES, { 'c-food': 110, 'c-eat': 20 }, 'week')
    expect(weekly[0]).toMatchObject({ key: 'c-eat', spent: 20, amount: 30, over: false })
    expect(weekly[1]).toMatchObject({ key: 'c-food', spent: 110, amount: 100, over: true })
  })

  it('is over only when spent is strictly greater than the amount', () => {
    const exact = groupBudgetRows([BUDGETS[0]], CATEGORIES, { 'c-food': 400 }, 'month')
    expect(exact[0].over).toBe(false)
    const over = groupBudgetRows([BUDGETS[0]], CATEGORIES, { 'c-food': 400.01 }, 'month')
    expect(over[0].over).toBe(true)
  })

  it('treats a category with no spend as 0 spent and returns empty for no budgets', () => {
    const rows = groupBudgetRows(BUDGETS, CATEGORIES, {}, 'month')
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.spent === 0 && r.over === false)).toBe(true)
    expect(groupBudgetRows([], CATEGORIES, {}, 'month')).toEqual([])
  })
})

describe('groupBudgetTrackRecord', () => {
  it('returns one entry per budget with the documented shape and a default of 6 periods', () => {
    const spendForRange = vi.fn(() => ({ 'c-food': 10, 'c-eat': 10 }))
    const out = groupBudgetTrackRecord(BUDGETS, CATEGORIES, spendForRange, 'month')
    expect(out).toHaveLength(2)
    for (const entry of out) {
      expect(entry).toHaveProperty('key')
      expect(entry).toHaveProperty('name')
      expect(entry).toHaveProperty('color')
      expect(entry).toHaveProperty('overCount')
      expect(entry).toHaveProperty('periods')
    }
    expect(out[0].periods).toBe(6)
    expect(spendForRange).toHaveBeenCalledTimes(6)
  })

  it('honours an explicit count', () => {
    const spendForRange = vi.fn(() => ({}))
    const out = groupBudgetTrackRecord(BUDGETS, CATEGORIES, spendForRange, 'week', 3)
    expect(spendForRange).toHaveBeenCalledTimes(3)
    expect(out[0].periods).toBe(3)
  })

  it('counts how many of the past periods exceeded the group budget', () => {
    let n = 0
    // Groceries (400): over in every other period (3 of 6); Eating out (120): never.
    const spendForRange = () => {
      n++
      return { 'c-food': n % 2 === 0 ? 450 : 150, 'c-eat': 1 }
    }
    const record = groupBudgetTrackRecord(BUDGETS, CATEGORIES, spendForRange, 'month')
    const food = record.find((e) => e.name === 'Groceries')
    const eat = record.find((e) => e.name === 'Eating out')
    expect(food).toMatchObject({ key: 'c-food', name: 'Groceries', overCount: 3, periods: 6 })
    expect(eat.overCount).toBe(0)
  })

  it('uses the week-scaled amount when period is week', () => {
    // 400/month => 100/week; 120 is over in week view only.
    const spendForRange = () => ({ 'c-food': 120 })
    const week = groupBudgetTrackRecord([BUDGETS[0]], CATEGORIES, spendForRange, 'week', 2)
    const month = groupBudgetTrackRecord([BUDGETS[0]], CATEGORIES, spendForRange, 'month', 2)
    expect(week[0].overCount).toBe(2)
    expect(month[0].overCount).toBe(0)
  })

  it('skips budgets whose category is missing', () => {
    const out = groupBudgetTrackRecord(
      [{ id: 'b9', group_id: 'g1', category_id: 'c-gone', amount: 10 }],
      CATEGORIES,
      () => ({}),
      'month'
    )
    expect(out).toEqual([])
  })
})

describe('fetchGroupBudgets', () => {
  it('reads group_budgets (not spending_thresholds) and returns the rows', async () => {
    state.result = { data: BUDGETS, error: null }
    const rows = await fetchGroupBudgets('g1')
    expect(rows).toEqual(BUDGETS)
    const froms = calls.filter((c) => c.kind === 'from').map((c) => c.table)
    expect(froms).toContain('group_budgets')
    expect(froms).not.toContain('spending_thresholds')
  })

  it('returns an empty array when there is no data', async () => {
    state.result = { data: null, error: null }
    expect(await fetchGroupBudgets('g1')).toEqual([])
  })

  it('propagates errors', async () => {
    state.result = { data: null, error: { message: 'boom' } }
    await expect(fetchGroupBudgets('g1')).rejects.toBeTruthy()
  })
})

describe('saveGroupBudget', () => {
  it('writes to group_budgets with the group, category and monthly amount', async () => {
    await saveGroupBudget('g1', 'c-food', 120)
    expect(calls.filter((c) => c.kind === 'from').map((c) => c.table)).toEqual(['group_budgets'])
    const payload = JSON.stringify(calls.filter((c) => c.kind === 'chain').map((c) => c.args))
    expect(payload).toContain('g1')
    expect(payload).toContain('c-food')
    expect(payload).toContain('120')
  })

  it('propagates errors', async () => {
    state.result = { data: null, error: { message: 'rls' } }
    await expect(saveGroupBudget('g1', 'c-food', 120)).rejects.toBeTruthy()
  })
})

describe('deleteGroupBudget', () => {
  it('deletes from group_budgets scoped by group and category', async () => {
    await deleteGroupBudget('g1', 'c-food')
    expect(calls.filter((c) => c.kind === 'from').map((c) => c.table)).toEqual(['group_budgets'])
    expect(calls.some((c) => c.kind === 'chain' && c.method === 'delete')).toBe(true)
    const payload = JSON.stringify(calls.filter((c) => c.kind === 'chain').map((c) => c.args))
    expect(payload).toContain('g1')
    expect(payload).toContain('c-food')
  })

  it('propagates errors', async () => {
    state.result = { data: null, error: { message: 'rls' } }
    await expect(deleteGroupBudget('g1', 'c-food')).rejects.toBeTruthy()
  })
})

describe('setGroupBudgetsEnabled', () => {
  it('calls the set_group_budgets_enabled RPC with target_group_id and enabled', async () => {
    state.result = { data: true, error: null }
    const out = await setGroupBudgetsEnabled('g1', true)
    expect(calls).toContainEqual({
      kind: 'rpc',
      fn: 'set_group_budgets_enabled',
      args: { target_group_id: 'g1', enabled: true },
    })
    expect(out).toBe(true)
  })

  it('returns the new boolean when disabling', async () => {
    state.result = { data: false, error: null }
    expect(await setGroupBudgetsEnabled('g1', false)).toBe(false)
  })

  it('propagates RPC errors (e.g. non-admin)', async () => {
    state.result = { data: null, error: { message: 'Only the group admin' } }
    await expect(setGroupBudgetsEnabled('g1', true)).rejects.toBeTruthy()
  })
})
