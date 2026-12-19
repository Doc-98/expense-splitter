import { createLruCache } from './lruCache'

// Cache-then-revalidate stores for the two stats pages (see lruCache.js for
// the sessionStorage mirroring and sign-out clearing). Keyed by id plus the
// device time zone, since the payload's day buckets depend on the zone:
// group id for Group Stats, user id for Your Stats.
export const groupStatsPayloadCache = createLruCache(5, 'spesa-cache-stats-group')
export const accountStatsPayloadCache = createLruCache(5, 'spesa-cache-stats-account')

export const statsCacheKey = (id, timeZone) => `${id}|${timeZone}`
