import {
  getActiveOfflineUser,
  readAllOfflineSnapshots,
  setActiveOfflineUser,
  setCachedOfflineLastUpdated,
  writeOfflineSnapshot,
} from './offlineDb'
import { clearAllLruCaches, hydratePersistedCacheEntry } from './lruCache'
import { clearCachedPersonalGroupId, setCachedPersonalGroupId } from './personalGroupCache'
import { clearOutboxMemoryState, hydrateOutboxForUser } from './offlineOutbox'

export const OFFLINE_PERSONAL_GROUP_NS = 'spesa-cache-personal-group'
export const OFFLINE_PROFILE_NS = 'spesa-cache-profile'

// Hydrates every registered (and future lazy-loaded) LRU cache, plus the
// personal-group id and profile display name, from IndexedDB records belonging
// strictly to `userId`. Switching to a different user clears in-memory caches
// and personalGroupCache first so user A's data can never leak into user B.
export async function hydrateOfflineCachesForUser(userId) {
  if (!userId) return { count: 0, lastUpdated: null, displayName: null }
  const prevUserId = getActiveOfflineUser()
  if (prevUserId && prevUserId !== userId) {
    clearCachedPersonalGroupId()
    clearAllLruCaches()
    clearOutboxMemoryState()
  }
  setActiveOfflineUser(userId)

  const snapshots = await readAllOfflineSnapshots(userId)
  // Another user became active (or sign-out ran) while the IDB read was in
  // flight — drop this stale result instead of populating their caches.
  if (getActiveOfflineUser() !== userId) {
    return { count: 0, lastUpdated: null, displayName: null }
  }
  await hydrateOutboxForUser(userId)
  if (getActiveOfflineUser() !== userId) {
    return { count: 0, lastUpdated: null, displayName: null }
  }
  let latest = null
  let displayName = null

  for (const snap of snapshots) {
    if (typeof snap.updatedAt === 'number' && Number.isFinite(snap.updatedAt)) {
      if (latest === null || snap.updatedAt > latest) latest = snap.updatedAt
    }

    if (snap.namespace === OFFLINE_PERSONAL_GROUP_NS && snap.key === 'id') {
      if (snap.value) setCachedPersonalGroupId(snap.value)
      continue
    }

    if (snap.namespace === OFFLINE_PROFILE_NS && snap.key === 'displayName') {
      if (typeof snap.value === 'string' && snap.value) displayName = snap.value
      continue
    }

    hydratePersistedCacheEntry(snap.namespace, snap.key, snap.value)
  }

  setCachedOfflineLastUpdated(latest)
  return { count: snapshots.length, lastUpdated: latest, displayName }
}

export function persistOfflinePersonalGroupId(userId, groupId) {
  if (!userId || !groupId) return
  writeOfflineSnapshot(userId, OFFLINE_PERSONAL_GROUP_NS, 'id', groupId)
}

export function persistOfflineDisplayName(userId, displayName) {
  if (!userId || !displayName) return
  writeOfflineSnapshot(userId, OFFLINE_PROFILE_NS, 'displayName', displayName)
}

// Plain, human-friendly formatting for the offline banner's "last updated" line.
export function formatLastUpdated(timestampMs, nowMs = Date.now()) {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) return ''
  const diffMs = Math.max(0, nowMs - timestampMs)
  const diffMin = Math.floor(diffMs / 60_000)

  if (diffMin < 1) return 'just now'
  if (diffMin < 60) return `${diffMin} min ago`

  const date = new Date(timestampMs)
  const now = new Date(nowMs)
  const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (sameDay) return `today at ${timeStr}`

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  if (isYesterday) return `yesterday at ${timeStr}`

  const dateOpts =
    date.getFullYear() === now.getFullYear()
      ? { day: 'numeric', month: 'short' }
      : { day: 'numeric', month: 'short', year: 'numeric' }
  return `${date.toLocaleDateString([], dateOpts)} at ${timeStr}`
}
