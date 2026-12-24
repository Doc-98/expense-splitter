import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { fetchAllGroupMembers } from './members'
import { fetchCategories } from './categories'
import { fetchGroupBills } from './groupViewSnapshot'
import { groupViewCache } from './groupViewCache'
import { setCachedGroupCurrency } from './groupCurrencyCache'
import { loadErrorMessage } from './loadErrorMessage'
import { useOnlineStatus } from './onlineStatus'
import { getQueueGroup } from './receiptQueue'

const EMPTY = { group: null, members: [], categories: [], bills: null }

function fromCache(groupId) {
  if (!groupId) return EMPTY
  // Going through several receipts, the last one had it already.
  const kept = getQueueGroup()
  if (kept?.group?.id === groupId) return { group: kept.group, members: kept.members, categories: kept.categories, bills: kept.bills }
  const cached = groupViewCache.get(groupId)
  return cached ? { group: cached.group, members: cached.allMembers, categories: cached.categories, bills: cached.bills ?? null } : EMPTY
}

// The chosen group's name, people, categories and earlier bills (those only
// to suggest a category, so they may stay null), for the new bill page:
// from the saved copy at once when there is one, then fresh. Without a
// connection the saved copy is all there is (`group` stays null when this
// device has none).
export function useNewBillGroup(groupId) {
  const { isOnline } = useOnlineStatus()
  const [state, setState] = useState(() => ({ groupId, ...fromCache(groupId), error: null }))
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    // Losing the connection keeps a group that has already loaded.
    setState((s) => (s.groupId === groupId && s.group ? { ...s, error: null } : { groupId, ...fromCache(groupId), error: null }))
    if (!groupId || !isOnline) return
    let cancelled = false
    async function load() {
      try {
        const [groupResult, members, categories] = await Promise.all([
          supabase.from('groups').select('*').eq('id', groupId).single(),
          fetchAllGroupMembers(groupId),
          fetchCategories(groupId),
        ])
        if (groupResult.error) throw groupResult.error
        if (cancelled) return
        if (groupResult.data?.currency_code) setCachedGroupCurrency(groupId, groupResult.data.currency_code)
        setState((s) => ({ ...s, group: groupResult.data, members, categories, error: null }))
      } catch (err) {
        if (!cancelled) setState((s) => ({ ...s, error: `Couldn't load this group: ${loadErrorMessage(err)}` }))
      }
    }
    load()
    // The group page has them already; from the main page they're fetched.
    if (!groupViewCache.get(groupId)?.bills) {
      fetchGroupBills(supabase, groupId)
        .then((bills) => !cancelled && setState((s) => ({ ...s, bills })))
        .catch(() => {})
    }
    return () => {
      cancelled = true
    }
  }, [groupId, isOnline, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  // For the one render right after switching groups, before the effect.
  const current = state.groupId === groupId ? state : { ...EMPTY, error: null }
  return { ...current, retry }
}
