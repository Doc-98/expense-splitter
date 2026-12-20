import { normalizeCurrencyCode } from './currency'
import { createLruCache } from './lruCache'

// Persisted pub/sub cache of groupId -> ISO currency_code so navigating into
// any /groups/:groupId/** route (including offline reloads) paints immediately
// with the group's currency and updates live when an admin changes it in
// Group Settings. Registered in lruCache so sign-out and account switching
// clear it automatically.
const cache = createLruCache(100, 'spesa-cache-group-currency')
const listeners = new Map() // groupId -> Set<(code) => void>

export function getCachedGroupCurrency(groupId) {
  return cache.get(groupId) ?? null
}

export function setCachedGroupCurrency(groupId, code) {
  if (!groupId || !code) return
  const normalized = normalizeCurrencyCode(code)
  if (cache.get(groupId) === normalized) return
  cache.set(groupId, normalized)
  const subs = listeners.get(groupId)
  if (subs) for (const fn of subs) fn(normalized)
}

export function subscribeGroupCurrency(groupId, fn) {
  let subs = listeners.get(groupId)
  if (!subs) {
    subs = new Set()
    listeners.set(groupId, subs)
  }
  subs.add(fn)
  return () => {
    subs.delete(fn)
    if (subs.size === 0) listeners.delete(groupId)
  }
}

export function clearGroupCurrencyCache() {
  cache.clear()
}
