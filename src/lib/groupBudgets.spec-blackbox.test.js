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

const CATS = [
  { id: 'c-food', name: 'Food', color: '#aa0000' },
  { id: 'c-fun', name: 'Fun', color: '#00aa00' },
]
const BUDGETS = [
  { id: 'b1', group_id: 'g1', category_id: 'c-food', amount: 100 },
  { id: 'b2', group_id: 'g1', category_id: 'c-fun', amount: 40 },
]

beforeEach(() => {
  calls.length = 0
  state.result = { data: [], error: null }
})

describe('groupBudgetRows', () => {
  it('measures progress with the total spend passed in per category (monthly)', () => {
    const rows = groupBudgetRows(BUDGETS, CATS, { 'c-food': 60, 'c-fun': 55 }, 'month')
    const food = rows.find((r) => r.categoryId === 'c-food')
    const fun = rows.find((r) => r.categoryId === 'c-fun')
    expect(food).toMatchObject({ name: 'Food', color: '#aa0000', spent: 60, amount: 100, over: false })
    expect(fun).toMatchObject({ name: 'Fun', color: '#00aa00', spent: 55, amount: 40, over: true })
    expect(food.key).toBeTruthy()
  })

  it('divides the stored monthly amount by 4 in week view', () => {
    const rows = groupBudgetRows(BUDGETS, CATS, { 'c-food': 30 }, 'week')
    const food = rows.find((r) => r.categoryId === 'c-food')
    expect(food.amount).toBe(25)
    expect(food.over).toBe(true)
  })

  it('is over only when spent is strictly greater than the amount', () => {
    const rows = groupBudgetRows([BUDGETS[0]], CATS, { 'c-food': 100 }, 'month')
    expect(rows[0].over).toBe(false)
    const rows2 = groupBudgetRows([BUDGETS[0]], CATS, { 'c-food': 100.01 }, 'month')
    expect(rows2[0].over).toBe(true)
  })

  it('treats a category with no spend as 0 spent', () => {
    const rows = groupBudgetRows(BUDGETS, CATS, {}, 'month')
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.spent === 0 && r.over === false)).toBe(true)
  })

  it('skips budgets whose category is not in categories', () => {
    const rows = groupBudgetRows(
      [...BUDGETS, { id: 'b3', group_id: 'g1', category_id: 'c-gone', amount: 10 }],
      CATS,
      { 'c-gone': 999 },
      'month'
    )
    expect(rows.map((r) => r.categoryId).sort()).toEqual(['c-food', 'c-fun'])
  })

  it('returns an empty list for no budgets', () => {
    expect(groupBudgetRows([], CATS, {}, 'month')).toEqual([])
  })

  it('accepts string amounts as returned by numeric columns', () => {
    const rows = groupBudgetRows([{ ...BUDGETS[0], amount: '100.00' }], CATS, { 'c-food': 120 }, 'month')
    expect(rows[0].amount).toBe(100)
    expect(rows[0].over).toBe(true)
  })
})

describe('groupBudgetTrackRecord', () => {
  it('returns one entry per budget with the documented shape and a default of 6 periods', () => {
    const spendForRange = vi.fn(() => ({ 'c-food': 10, 'c-fun': 10 }))
    const out = groupBudgetTrackRecord(BUDGETS, CATS, spendForRange, 'month')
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
    const out = groupBudgetTrackRecord(BUDGETS, CATS, spendForRange, 'week', 3)
    expect(spendForRange).toHaveBeenCalledTimes(3)
    expect(out[0].periods).toBe(3)
  })

  it('counts the periods that went over budget', () => {
    let n = 0
    // Food budget 100: over in every other past period (3 of 6); Fun never.
    const spendForRange = () => {
      n++
      return { 'c-food': n % 2 === 0 ? 150 : 50, 'c-fun': 1 }
    }
    const out = groupBudgetTrackRecord(BUDGETS, CATS, spendForRange, 'month')
    const food = out.find((e) => e.name === 'Food')
    const fun = out.find((e) => e.name === 'Fun')
    expect(food.overCount).toBe(3)
    expect(fun.overCount).toBe(0)
  })

  it('uses the week-scaled amount when period is week', () => {
    // 100/month => 25/week; 30 is over in week view only.
    const spendForRange = () => ({ 'c-food': 30 })
    const week = groupBudgetTrackRecord([BUDGETS[0]], CATS, spendForRange, 'week', 2)
    const month = groupBudgetTrackRecord([BUDGETS[0]], CATS, spendForRange, 'month', 2)
    expect(week[0].overCount).toBe(2)
    expect(month[0].overCount).toBe(0)
  })

  it('skips budgets whose category is missing', () => {
    const out = groupBudgetTrackRecord(
      [{ id: 'b9', group_id: 'g1', category_id: 'c-gone', amount: 10 }],
      CATS,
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
