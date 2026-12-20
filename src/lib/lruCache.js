import { getActiveOfflineUser, writeOfflineSnapshot } from './offlineDb'
import { isNavigatorOnline } from './onlineStatus'

// A tiny in-memory LRU: at most maxEntries keys are kept, and the least
// recently touched one (by either get or set) is evicted first. Backed by a
// plain Map — insertion order doubles as recency order here, since both
// get() and set() delete-then-re-insert the touched key to push it to the
// end.
//
// Optionally mirrored to sessionStorage (pass `storageKey`) so a browser
// refresh doesn't lose it — without this, every one of these caches used to
// go back to nothing on refresh, which is exactly the "group list/bill
// list/stats look empty for a second" gap this was built to close: the
// cache-then-revalidate pattern already used everywhere a cache like this
// is read now survives a refresh the same way it already survives
// navigating away and back within a session, painting the old (still
// probably correct) data immediately instead of nothing, then quietly
// replacing it once the real fetch resolves — no separate "diff and patch"
// machinery needed, since every list here is already keyed by id, so
// React only re-renders whatever the real fetch says actually changed.
//
// sessionStorage specifically, not localStorage: this is about surviving
// *this tab's* refresh, not becoming a longer-lived store that could still
// be serving days-old data next time the browser opens — it's gone the
// moment the tab actually closes, same lifetime as the in-memory Map would
// have had anyway if refresh didn't wipe it.
//
// Writes are debounced and size-guarded: a burst of realtime updates (a
// bulk import, several rapid edits) coalesces into one write instead of
// one per change, and a cache entry that's grown too large to serialize
// cheaply (an old, heavily-imported group's full bill history, never
// windowed for the "real" fetch the way the app-boot prefetch is) is
// silently skipped rather than blocking the main thread or throwing a
// quota error — that group just falls back to today's plain
// fetch-then-render on refresh, same as before this existed, while every
// ordinary-sized group gets the full benefit.
const PERSIST_DEBOUNCE_MS = 400
// Comfortably under sessionStorage's typical ~5MB-per-origin quota even
// with several caches sharing it — a generous ceiling for a single cache
// entry, not a target.
const MAX_PERSIST_BYTES = 1_500_000

// Plain JSON.stringify/parse silently mangles Map and Set: a Map has no
// own enumerable properties, so it serializes as "{}" and comes back as a
// plain object — one that looks fine until something calls a Map-only
// method like .values() on it and throws. That's exactly what happened to
// accountStatsCache's cached myParticipantByGroup (a real Map) after a
// refresh on the stats page: it silently became {}, and the next render
// crashed with no error boundary anywhere in the app to catch it, taking
// the whole page (and, until a real reload, every page after it) down
// with it. Cached payloads are free to hold a Map or Set — GroupView's,
// GroupStats', and the groups list's payloads happen not to today, but
// nothing stops a future one from doing exactly what AccountStats did —
// so the round-trip is fixed generically here rather than by keeping every
// payload Map/Set-free by convention.
function reviveMapsAndSets(_key, value) {
  if (value && typeof value === 'object') {
    if (value.__type === 'Map' && Array.isArray(value.entries)) return new Map(value.entries)
    if (value.__type === 'Set' && Array.isArray(value.values)) return new Set(value.values)
  }
  return value
}

function replaceMapsAndSets(_key, value) {
  if (value instanceof Map) return { __type: 'Map', entries: Array.from(value.entries()) }
  if (value instanceof Set) return { __type: 'Set', values: Array.from(value.values()) }
  return value
}

// Every cache this module has ever created, so sign-out can clear all of
// them without a hand-kept list that a new cache quietly falls off of (six
// of the twelve were missing from signOut.js's list before this existed).
const registry = new Set()
// Persisted caches indexed by storageKey, plus entries hydrated from IndexedDB
// for lazy-loaded routes whose cache module hasn't been imported yet.
const persistedRegistry = new Map()
const pendingHydration = new Map()

// Every persisted cache's storageKey shares this prefix. Sign-out also
// sweeps sessionStorage for it, so a cache whose module hasn't been
// imported yet in this tab (route-level code splitting can leave some
// unloaded) still can't hand the previous account's persisted blob to the
// next one once it does load.
export const PERSISTED_CACHE_KEY_PREFIX = 'spesa-cache-'

// Called by offlineHydration.js when restoring a user's IndexedDB snapshots on
// cold PWA start. Populates the cache immediately if its module is already
// loaded, or queues the entry so lazy-loaded caches pick it up on creation.
export function hydratePersistedCacheEntry(storageKey, key, value) {
  if (!storageKey || key == null) return
  const existing = persistedRegistry.get(storageKey)
  if (existing) {
    existing.hydrateEntry(key, value)
    return
  }
  let bucket = pendingHydration.get(storageKey)
  if (!bucket) {
    bucket = new Map()
    pendingHydration.set(storageKey, bucket)
  }
  bucket.set(key, value)
}

export function clearAllLruCaches() {
  pendingHydration.clear()
  for (const cache of registry) cache.clear()
  try {
    const stale = []
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)
      if (key && key.startsWith(PERSISTED_CACHE_KEY_PREFIX)) stale.push(key)
    }
    for (const key of stale) sessionStorage.removeItem(key)
  } catch {
    // Storage unavailable — nothing persisted to clear.
  }
}

export function createLruCache(maxEntries = 5, storageKey = null) {
  const map = new Map()
  let persistTimer = null
  const pendingOfflineKeys = new Set()

  if (storageKey) {
    try {
      const raw = sessionStorage.getItem(storageKey)
      const entries = raw ? JSON.parse(raw, reviveMapsAndSets) : null
      if (Array.isArray(entries)) {
        for (const [key, value] of entries) map.set(key, value)
      }
    } catch {
      // Corrupt or blocked storage — start empty, same as any other fresh
      // tab. Never lets a bad persisted blob break the app.
    }
    // Pull in any IndexedDB snapshots already hydrated before this lazy module
    // loaded, without overwriting fresher entries already in sessionStorage.
    const queued = pendingHydration.get(storageKey)
    if (queued) {
      for (const [key, value] of queued.entries()) {
        if (!map.has(key)) {
          map.set(key, value)
          if (map.size > maxEntries) map.delete(map.keys().next().value)
        }
      }
      pendingHydration.delete(storageKey)
    }
  }

  function persistNow() {
    if (!storageKey) return
    const userId = getActiveOfflineUser()
    if (userId && pendingOfflineKeys.size > 0 && isNavigatorOnline()) {
      const keysToWrite = Array.from(pendingOfflineKeys)
      pendingOfflineKeys.clear()
      for (const key of keysToWrite) {
        if (map.has(key)) {
          writeOfflineSnapshot(userId, storageKey, key, map.get(key))
        }
      }
    } else {
      pendingOfflineKeys.clear()
    }
    try {
      const serialized = JSON.stringify(Array.from(map.entries()), replaceMapsAndSets)
      if (serialized.length > MAX_PERSIST_BYTES) {
        sessionStorage.removeItem(storageKey)
        return
      }
      sessionStorage.setItem(storageKey, serialized)
    } catch {
      // Quota exceeded, storage disabled (some browsers' private mode), or
      // a value that doesn't round-trip through JSON — the in-memory
      // cache keeps working fine for the rest of this tab's life either
      // way, it just won't survive a refresh this one time.
    }
  }

  function schedulePersist() {
    if (!storageKey) return
    clearTimeout(persistTimer)
    persistTimer = setTimeout(persistNow, PERSIST_DEBOUNCE_MS)
  }

  const cache = {
    get(key) {
      if (!map.has(key)) return undefined
      const value = map.get(key)
      map.delete(key)
      map.set(key, value)
      return value
    },
    set(key, value) {
      map.delete(key)
      map.set(key, value)
      if (map.size > maxEntries) {
        map.delete(map.keys().next().value)
      }
      if (storageKey) {
        pendingOfflineKeys.add(key)
        schedulePersist()
      }
    },
    // Populates from IndexedDB hydration without scheduling a write-back to
    // IndexedDB or overwriting a fresher value already in memory.
    hydrateEntry(key, value) {
      if (map.has(key)) return
      map.set(key, value)
      if (map.size > maxEntries) {
        map.delete(map.keys().next().value)
      }
    },
    // On sign-out (see AppHeader.jsx) — group/account ids aren't scoped to
    // a particular signed-in account, so on a shared device where a second
    // person signs in on the same tab afterward, leaving these entries (in
    // memory or in sessionStorage) would paint the first person's cached
    // data on screen for however briefly it takes the real fetch to
    // correct it.
    clear() {
      clearTimeout(persistTimer)
      pendingOfflineKeys.clear()
      map.clear()
      if (storageKey) {
        try {
          sessionStorage.removeItem(storageKey)
        } catch {
          // Same reasoning as persistNow above — nothing left to clean up
          // if storage isn't writable in the first place.
        }
      }
    },
  }
  registry.add(cache)
  if (storageKey) persistedRegistry.set(storageKey, cache)
  return cache
}
