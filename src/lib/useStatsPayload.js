import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useOnlineStatus } from './onlineStatus'
import { deviceTimeZone, fetchAccountStats, fetchGroupStats } from './statsApi'
import { accountStatsPayloadCache, groupStatsPayloadCache, statsCacheKey } from './statsPayloadCache'

// The numbers the stats pages are worked out from, for a page that only needs
// a few of them: what those pages cached first, then fresh. Null until there
// are some. Pass `groupId` for a group's, else they're yours.
export function useStatsPayload({ userId, groupId = null, enabled = true }) {
  const { isOnline } = useOnlineStatus()
  const [payload, setPayload] = useState(() => {
    const cache = groupId ? groupStatsPayloadCache : accountStatsPayloadCache
    return cache.get(statsCacheKey(groupId ?? userId, deviceTimeZone()))?.payload ?? null
  })
  useEffect(() => {
    if (!enabled || !isOnline) return
    let cancelled = false
    const zone = deviceTimeZone()
    ;(groupId ? fetchGroupStats(supabase, groupId, zone) : fetchAccountStats(supabase, zone))
      .then((data) => !cancelled && data && setPayload(data))
      // Extra to what's on the page: without it, it's just not said.
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [enabled, isOnline, groupId, userId])
  return payload
}
