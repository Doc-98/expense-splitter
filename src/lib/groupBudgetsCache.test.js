import { beforeEach, describe, expect, it } from 'vitest'
import { groupBudgetsCache } from './groupBudgetsCache'

beforeEach(() => {
  groupBudgetsCache.clear()
})

describe('groupBudgetsCache', () => {
  it('exposes the shared LRU cache API', () => {
    expect(typeof groupBudgetsCache.get).toBe('function')
    expect(typeof groupBudgetsCache.set).toBe('function')
  })

  it('round-trips a value', () => {
    groupBudgetsCache.set('g1', { budgets: [1] })
    expect(groupBudgetsCache.get('g1')).toEqual({ budgets: [1] })
    expect(groupBudgetsCache.get('missing')).toBeUndefined()
  })

  it('keeps at most 5 entries, evicting the least recently used', () => {
    for (const k of ['a', 'b', 'c', 'd', 'e']) groupBudgetsCache.set(`lru-${k}`, k)
    groupBudgetsCache.get('lru-a') // touch
    groupBudgetsCache.set('lru-f', 'f')
    expect(groupBudgetsCache.get('lru-a')).toBe('a')
    expect(groupBudgetsCache.get('lru-b')).toBeUndefined()
    expect(groupBudgetsCache.get('lru-f')).toBe('f')
  })
})
