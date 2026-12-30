import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useOnlineStatus } from './onlineStatus'

// How many of a group's bills have no category, null until that's known.
export function useUncategorizedCount(groupId, enabled = true) {
  const { isOnline } = useOnlineStatus()
  const [count, setCount] = useState(null)
  useEffect(() => {
    if (!enabled || !isOnline) return
    let cancelled = false
    async function load() {
      const { count: found, error } = await supabase
        .from('bills')
        .select('id', { count: 'exact', head: true })
        .eq('group_id', groupId)
        .is('category_id', null)
      if (!cancelled && !error) setCount(found)
    }
    load()
    return () => {
      cancelled = true
    }
  }, [groupId, enabled, isOnline])
  return count
}

export function uncategorizedHint(count) {
  if (count === null) return 'The ones without a category'
  if (count === 0) return 'All of them have one'
  return `${count} ${count === 1 ? 'has' : 'have'} no category yet`
}
