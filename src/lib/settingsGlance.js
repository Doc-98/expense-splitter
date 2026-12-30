import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useCurrency } from '../context/CurrencyContext'
import { useOnlineStatus } from './onlineStatus'
import { formatShortDate } from './billDate'
import { avatarIconCache, ACCOUNT_AVATAR_ICON_CACHE_KEY } from './avatarIconCache'
import { budgetComparisonRange, monthlyToDisplayAmount } from './budgetPeriod'
import { budgetsCache, BUDGETS_CACHE_KEY } from './budgetsCache'
import { fetchCategories } from './categories'
import { fetchGroupBudgets } from './groupBudgets'
import { groupBudgetsCache } from './groupBudgetsCache'
import { groupCategoriesCache } from './groupCategoriesCache'
import { fetchGroupRole } from './groupRole'
import { groupRosterCache } from './groupRosterCache'
import { groupSubscriptionsCache } from './groupSubscriptionsCache'
import { fetchGroupRosterData, fetchGroupSubscriptionsData } from './prefetchGroupSettings'
import { fetchBudgetsData, fetchSettingsGroupsRows } from './prefetchSettings'
import { fetchNotificationSettings, getCurrentDeviceEndpoint } from './pushNotifications'
import { getReceiptSettings } from './receiptSettings'
import { settingsGroupsCache, SETTINGS_GROUPS_CACHE_KEY } from './settingsGroupsCache'
import { getStatsPreferences } from './statsPreferences'
import {
  accountCurrencies,
  filterAccountPayloadByCurrency,
  groupStatsForRange,
  makeSpendForRangeFromPayload,
} from './statsPayload'
import { useStatsPayload } from './useStatsPayload'

// What the settings pages say about each section before it's opened. Each is
// null, or undefined in a cache, until it's known: then the page says what the
// section is for instead.

// What's cached, then what's true now, asked again whenever `on` comes back.
function useCachedThenFresh(cache, key, fetchFresh, on) {
  const { isOnline } = useOnlineStatus()
  const [fresh, setFresh] = useState(null)
  useEffect(() => {
    if (!on || !isOnline) return
    let cancelled = false
    fetchFresh()
      .then((data) => {
        cache.set(key, data)
        if (!cancelled) setFresh({ key, data })
      })
      // The section itself says so when it's opened.
      .catch(() => {})
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, on, isOnline])
  // The cache is what a section just changed, so it goes first.
  return cache.get(key) ?? (fresh?.key === key ? fresh.data : null)
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// ---------- Yours ----------

// Budgets have no currency of their own: they're in your Personal space's,
// and only what's spent in that one counts, as on Your stats.
export function useOwnSpend(userId, period, on = true) {
  const { code: defaultCurrency } = useCurrency()
  const payload = useStatsPayload({ userId, enabled: on })
  const currency = payload?.groups?.find((g) => g.is_personal)?.currency_code || defaultCurrency
  const spentByKey = useMemo(() => {
    if (!payload) return null
    const own = accountCurrencies(payload).length > 1 ? filterAccountPayloadByCurrency(payload, currency) : payload
    return makeSpendForRangeFromPayload(own)(budgetComparisonRange(period))
  }, [payload, currency, period])
  return { currency, spentByKey }
}

let lastNotifications = null

function useNotificationsGlance(userId, on) {
  const { isOnline } = useOnlineStatus()
  const [glance, setGlance] = useState(lastNotifications)
  useEffect(() => {
    if (!on || !isOnline) return
    let cancelled = false
    Promise.all([fetchNotificationSettings(supabase, userId), getCurrentDeviceEndpoint()])
      .then(([{ preferences, subscriptions }, endpoint]) => {
        lastNotifications = {
          userId,
          isOn: Boolean(endpoint) && subscriptions.some((s) => s.endpoint === endpoint),
          preferences,
        }
        if (!cancelled) setGlance(lastNotifications)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [userId, on, isOnline])
  return glance?.userId === userId ? glance : null
}

const KINDS = ['bills_enabled', 'payments_enabled', 'subscriptions_enabled', 'budget_alerts_enabled']
const READERS = { spatial: 'this device', gemini: 'Google Gemini', claude: 'Anthropic Claude', ollama: 'your own computer' }

export function describeNotifications(glance) {
  if (!glance) return 'What Spesa tells you about'
  if (!glance.isOn) return 'Off on this device'
  const { preferences } = glance
  const kinds = KINDS.filter((kind) => preferences[kind]).length
  const hours = [preferences.quiet_hours_start, preferences.quiet_hours_end].map((time) => String(time).slice(0, 5))
  return `${kinds === KINDS.length ? 'All on' : `${kinds} of ${KINDS.length} on`}${
    preferences.quiet_hours_enabled ? `, quiet ${hours[0]} to ${hours[1]}` : ''
  }`
}

const describeBudgets = (set, period) => (set === 0 ? 'None set' : `${set} set, ${period === 'week' ? 'weekly' : 'monthly'}`)

// How much of each budget is gone, up to four, for the bars on a tile.
const shares = (budgets) =>
  budgets.slice(0, 4).map(({ color, spent, amount }) => ({ color, share: amount > 0 ? Math.min(1, spent / amount) : 0 }))

async function fetchAccountAvatar(userId) {
  const { data, error } = await supabase.from('profiles').select('default_avatar_icon').eq('id', userId).single()
  if (error) throw error
  return data?.default_avatar_icon || null
}

export function useAccountGlance({ userId, on, withPictures }) {
  const groups = useCachedThenFresh(settingsGroupsCache, SETTINGS_GROUPS_CACHE_KEY, () => fetchSettingsGroupsRows(userId), on)
  const budgets = useCachedThenFresh(budgetsCache, BUDGETS_CACHE_KEY, () => fetchBudgetsData(userId), on)
  const notifications = useNotificationsGlance(userId, on)
  const avatarIcon = useCachedThenFresh(avatarIconCache, ACCOUNT_AVATAR_ICON_CACHE_KEY, () => fetchAccountAvatar(userId), on)
  const { budgetPeriod: period } = getStatsPreferences()
  const { spentByKey } = useOwnSpend(userId, period, on && withPictures)
  const set = budgets && [...budgets.thresholdByKey.entries()].filter(([, { amount }]) => Number(amount) > 0)
  return {
    avatarIcon,
    groups,
    groupsSay: groups ? (groups.length === 0 ? 'None yet' : count(groups.length, 'group')) : 'The ones you’re in',
    budgetsSay: set ? describeBudgets(set.length, period) : 'Limits for your own spending',
    budgetBars: shares(
      (set || []).map(([key, { amount, category_name: name }]) => ({
        name,
        color: budgets.customCategories.find((c) => c.name.toLowerCase() === key)?.color,
        spent: spentByKey?.[key]?.amount ?? 0,
        amount: monthlyToDisplayAmount(Number(amount), period),
      }))
    ).map((bar, i) => ({ ...bar, name: set[i][1].category_name })),
    notifications,
    notificationsSay: describeNotifications(notifications),
    scanSay: `Read by ${READERS[getReceiptSettings().strategyId] ?? READERS.spatial}`,
  }
}

// ---------- A group's ----------

async function fetchGroupBudgetsData(groupId, userId) {
  const [role, categories, budgets] = await Promise.all([
    fetchGroupRole(supabase, groupId, userId),
    fetchCategories(groupId),
    fetchGroupBudgets(groupId),
  ])
  return { isAdmin: Boolean(role.isAdmin), enabled: Boolean(role.groupBudgetsEnabled), categories, budgets }
}

export function useGroupGlance({ groupId, userId, isPersonal, on, withPictures }) {
  const shared = on && !isPersonal
  const roster = useCachedThenFresh(groupRosterCache, groupId, () => fetchGroupRosterData(groupId), on)
  const categories = useCachedThenFresh(groupCategoriesCache, groupId, () => fetchCategories(groupId), on)
  const subscriptions = useCachedThenFresh(groupSubscriptionsCache, groupId, () => fetchGroupSubscriptionsData(groupId), on)
  const budgets = useCachedThenFresh(groupBudgetsCache, groupId, () => fetchGroupBudgetsData(groupId, userId), shared)
  const { budgetPeriod: period } = getStatsPreferences()
  const payload = useStatsPayload({ userId, groupId, enabled: shared && withPictures && Boolean(budgets?.enabled) })
  const spent = useMemo(() => payload && groupStatsForRange(payload, budgetComparisonRange(period)).categories, [payload, period])

  const people = roster?.members.filter((m) => m.active) ?? []
  const guests = people.filter((m) => m.isGuest).length
  const next = subscriptions?.templates
    .filter((t) => t.active)
    .reduce((first, t) => (!first || t.next_due_date < first.next_due_date ? t : first), null)
  const set = budgets?.budgets.filter((b) => Number(b.amount) > 0) ?? []

  return {
    people,
    peopleSay: roster
      ? `${count(people.length - guests, 'member')}${guests ? `, ${count(guests, 'guest')}` : ''}`
      : 'Members, guests and the invite link',
    categories,
    categoriesSay: categories ? count(categories.length, 'category', 'categories') : 'Names and colors',
    next,
    subscriptionsSay: !subscriptions
      ? 'What repeats by itself'
      : subscriptions.templates.length === 0
        ? 'None yet'
        : next
          ? `Next: ${next.title}, ${formatShortDate(next.next_due_date, { includeYear: false })}`
          : 'All paused',
    budgetsSay: !budgets ? 'Limits for the whole group' : budgets.enabled ? describeBudgets(set.length, period) : 'Off',
    budgetBars: budgets?.enabled
      ? shares(
          set.map((b) => ({
            color: budgets.categories.find((c) => c.id === b.category_id)?.color,
            spent: Number(spent?.[b.category_id] || 0),
            amount: monthlyToDisplayAmount(Number(b.amount), period),
          }))
        )
      : [],
  }
}
