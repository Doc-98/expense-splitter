import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { budgetsCache, BUDGETS_CACHE_KEY } from './budgetsCache'
import { clearAllLruCaches } from './lruCache'
import { groupRosterCache } from './groupRosterCache'
import { describeNotifications, useAccountGlance, useGroupGlance } from './settingsGlance'
import { setStatsPreferences } from './statsPreferences'

const m = vi.hoisted(() => ({
  budgets: vi.fn(),
  groups: vi.fn(),
  roster: vi.fn(),
  subscriptions: vi.fn(),
  categories: vi.fn(),
  notifications: vi.fn(),
  online: { value: true },
}))
vi.mock('../supabaseClient', () => {
  const chain = new Proxy(
    {},
    { get: (_t, prop) => (prop === 'then' ? (r) => Promise.resolve({ data: null, count: 0, error: null }).then(r) : () => chain) }
  )
  return { supabase: { from: () => chain, rpc: () => chain } }
})
vi.mock('../context/CurrencyContext', () => ({ useCurrency: () => ({ code: 'EUR' }) }))
vi.mock('./onlineStatus', () => ({ useOnlineStatus: () => ({ isOnline: m.online.value }) }))
vi.mock('./useStatsPayload', () => ({ useStatsPayload: () => null }))
vi.mock('./prefetchSettings', () => ({ fetchBudgetsData: m.budgets, fetchSettingsGroupsRows: m.groups }))
vi.mock('./prefetchGroupSettings', () => ({
  fetchGroupRosterData: m.roster,
  fetchGroupSubscriptionsData: m.subscriptions,
}))
vi.mock('./categories', async (original) => ({ ...(await original()), fetchCategories: m.categories }))
vi.mock('./pushNotifications', async (original) => ({
  ...(await original()),
  fetchNotificationSettings: m.notifications,
  getCurrentDeviceEndpoint: () => Promise.resolve(null),
}))

beforeEach(() => {
  clearAllLruCaches()
  localStorage.clear()
  m.online.value = true
  m.budgets.mockReset().mockResolvedValue({ customCategories: [], thresholdByKey: new Map() })
  m.groups.mockReset().mockResolvedValue([])
  m.roster.mockReset().mockResolvedValue({ name: 'Casa', members: [] })
  m.subscriptions.mockReset().mockResolvedValue({ templates: [] })
  m.categories.mockReset().mockResolvedValue([])
  m.notifications.mockReset().mockResolvedValue({ preferences: {}, subscriptions: [] })
})

describe('describeNotifications', () => {
  const all = { bills_enabled: true, payments_enabled: true, subscriptions_enabled: true, budget_alerts_enabled: true }
  it.each([
    [null, 'What Spesa tells you about'],
    [{ isOn: false, preferences: all }, 'Off on this device'],
    [{ isOn: true, preferences: all }, 'All on'],
    [{ isOn: true, preferences: { ...all, bills_enabled: false } }, '3 of 4 on'],
    [
      { isOn: true, preferences: { ...all, quiet_hours_enabled: true, quiet_hours_start: '22:00:00', quiet_hours_end: '08:00:00' } },
      'All on, quiet 22:00 to 08:00',
    ],
  ])('%o: %s', (glance, words) => expect(describeNotifications(glance)).toBe(words))
})

describe('your own settings', () => {
  const glance = (options) => renderHook(() => useAccountGlance({ userId: 'u1', on: true, ...options })).result

  it('says what is cached at once, then what is true now', async () => {
    budgetsCache.set(BUDGETS_CACHE_KEY, { customCategories: [], thresholdByKey: new Map([['groceries', { amount: 100 }]]) })
    m.budgets.mockResolvedValue({
      customCategories: [],
      thresholdByKey: new Map([
        ['groceries', { amount: 100 }],
        ['health', { amount: 30 }],
      ]),
    })
    const result = glance()
    expect(JSON.stringify(result.current)).toContain('1 set, monthly')
    await waitFor(() => expect(JSON.stringify(result.current)).toContain('2 set, monthly'))
  })

  it('says weekly budgets are', async () => {
    setStatsPreferences({ budgetPeriod: 'week' })
    m.budgets.mockResolvedValue({ customCategories: [], thresholdByKey: new Map([['health', { amount: 30 }]]) })
    const result = glance()
    await waitFor(() => expect(JSON.stringify(result.current)).toContain('1 set, weekly'))
  })

  it('claims nothing when it can’t be fetched', async () => {
    m.budgets.mockRejectedValue(new Error('no'))
    const result = glance()
    await waitFor(() => expect(m.budgets).toHaveBeenCalled())
    expect(JSON.stringify(result.current)).not.toContain('None set')
  })

  it('keeps nothing that comes in after leaving, nor after signing out', async () => {
    const { result, unmount } = renderHook(() => useAccountGlance({ userId: 'u1', on: true }))
    await waitFor(() => expect(JSON.stringify(result.current)).toContain('Off on this device'))
    unmount()
    clearAllLruCaches()

    let arrive
    m.budgets.mockReturnValue(new Promise((resolve) => (arrive = resolve)))
    m.notifications.mockReturnValue(new Promise(() => {}))
    const again = renderHook(() => useAccountGlance({ userId: 'u1', on: true }))
    expect(JSON.stringify(again.result.current)).not.toContain('Off on this device')
    again.unmount()
    arrive({ customCategories: [], thresholdByKey: new Map() })
    await new Promise((resolve) => setTimeout(resolve))
    expect(budgetsCache.get(BUDGETS_CACHE_KEY)).toBeUndefined()
  })

  it.each([
    ['offline', () => (m.online.value = false), {}],
    ['not on', () => {}, { on: false }],
  ])('asks nothing while %s', async (_name, prepare, options) => {
    prepare()
    glance(options)
    await Promise.resolve()
    expect(m.budgets).not.toHaveBeenCalled()
    expect(m.notifications).not.toHaveBeenCalled()
  })
})

describe("a group's settings", () => {
  it('keeps two groups apart', async () => {
    const person = (id) => ({ id, name: id, active: true, isGuest: false })
    m.roster.mockImplementation(async (id) => ({ members: id === 'g1' ? [person('a')] : [person('a'), person('b')] }))
    const { result, rerender } = renderHook(({ groupId }) => useGroupGlance({ groupId, userId: 'u1', isPersonal: false, on: true }), {
      initialProps: { groupId: 'g1' },
    })
    await waitFor(() => expect(JSON.stringify(result.current)).toContain('1 member'))
    rerender({ groupId: 'g2' })
    expect(JSON.stringify(result.current)).not.toContain('1 member')
    await waitFor(() => expect(JSON.stringify(result.current)).toContain('2 members'))
    expect(groupRosterCache.get('g1').members).toHaveLength(1)
  })
})
