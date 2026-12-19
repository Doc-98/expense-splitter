// Per-user IndexedDB persistence for read-only offline mode (Roadmap §2).
//
// Stores last-seen online snapshots keyed by user.id so closing and reopening
// the PWA offline shows groups, recent bills, visited bill details, balances
// and stats instead of empty screens and raw fetch errors. All data is deleted
// on sign-out (see signOut.js) so financial data never stays readable on a
// shared or borrowed device.
//
// Everything here is strictly best-effort: if IndexedDB is unavailable, blocked
// (e.g. private browsing), or throws, reads return empty/null and writes fail
// silently so the live online app is never disrupted.

export const OFFLINE_DB_NAME = 'spesa-offline'
export const OFFLINE_STORE_NAME = 'snapshots'
const OFFLINE_DB_VERSION = 1
const AUTH_USER_KEY = '__auth__'
const AUTH_RECORD_ID = `${AUTH_USER_KEY}:session:current`

let activeUserId = null
let cachedLastUpdated = null
const lastUpdatedListeners = new Set()

let openedIndexedDb = null
let dbPromise = null

function notifyLastUpdated() {
  for (const listener of lastUpdatedListeners) {
    try {
      listener(cachedLastUpdated)
    } catch {
      // A misbehaving subscriber must never block other listeners.
    }
  }
}

export function setCachedOfflineLastUpdated(timestampMs) {
  const next = typeof timestampMs === 'number' && Number.isFinite(timestampMs) ? timestampMs : null
  if (next === cachedLastUpdated) return
  cachedLastUpdated = next
  notifyLastUpdated()
}

export function getCachedOfflineLastUpdated() {
  return cachedLastUpdated
}

export function subscribeOfflineLastUpdated(listener) {
  lastUpdatedListeners.add(listener)
  return () => {
    lastUpdatedListeners.delete(listener)
  }
}

export function setActiveOfflineUser(userId) {
  const next = userId || null
  if (next === activeUserId) return
  activeUserId = next
  setCachedOfflineLastUpdated(null)
}

export function getActiveOfflineUser() {
  return activeUserId
}

function getIndexedDb() {
  try {
    return typeof globalThis !== 'undefined' ? globalThis.indexedDB || null : null
  } catch {
    return null
  }
}

function openOfflineDb() {
  const idb = getIndexedDb()
  if (!idb) return Promise.resolve(null)
  if (dbPromise && openedIndexedDb === idb) return dbPromise

  openedIndexedDb = idb
  dbPromise = new Promise((resolve) => {
    try {
      const request = idb.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(OFFLINE_STORE_NAME)) {
          const store = db.createObjectStore(OFFLINE_STORE_NAME, { keyPath: 'id' })
          store.createIndex('by_user', 'userId', { unique: false })
        }
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          db.close()
          if (openedIndexedDb === idb) dbPromise = null
        }
        resolve(db)
      }
      request.onerror = () => {
        if (openedIndexedDb === idb) dbPromise = null
        resolve(null)
      }
      request.onblocked = () => {
        resolve(null)
      }
    } catch {
      if (openedIndexedDb === idb) dbPromise = null
      resolve(null)
    }
  })

  return dbPromise
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'))
  })
}

function makeRecordId(userId, namespace, key) {
  return `${userId}:${namespace}:${key}`
}

export async function writeOfflineSnapshot(userId, namespace, key, value, updatedAt = Date.now()) {
  if (!userId || !namespace || key == null) return
  const db = await openOfflineDb()
  if (!db) return

  const record = {
    id: makeRecordId(userId, namespace, String(key)),
    userId: String(userId),
    namespace: String(namespace),
    key: String(key),
    value,
    updatedAt,
  }

  try {
    const tx = db.transaction(OFFLINE_STORE_NAME, 'readwrite')
    tx.objectStore(OFFLINE_STORE_NAME).put(record)
    await txDone(tx)
    if (activeUserId === userId && (cachedLastUpdated === null || updatedAt > cachedLastUpdated)) {
      setCachedOfflineLastUpdated(updatedAt)
    }
  } catch {
    // Quota exceeded, private mode, or non-cloneable value — ignore cleanly.
  }
}

export async function readOfflineSnapshot(userId, namespace, key) {
  if (!userId || !namespace || key == null) return null
  const db = await openOfflineDb()
  if (!db) return null

  try {
    const tx = db.transaction(OFFLINE_STORE_NAME, 'readonly')
    const record = await requestToPromise(
      tx.objectStore(OFFLINE_STORE_NAME).get(makeRecordId(userId, namespace, String(key)))
    )
    if (!record || record.userId !== String(userId)) return null
    return { value: record.value, updatedAt: record.updatedAt }
  } catch {
    return null
  }
}

export async function readAllOfflineSnapshots(userId) {
  if (!userId) return []
  const db = await openOfflineDb()
  if (!db) return []

  try {
    const tx = db.transaction(OFFLINE_STORE_NAME, 'readonly')
    const store = tx.objectStore(OFFLINE_STORE_NAME)
    let records
    if (store.indexNames && store.indexNames.contains('by_user')) {
      const index = store.index('by_user')
      const range = typeof IDBKeyRange !== 'undefined' ? IDBKeyRange.only(String(userId)) : String(userId)
      records = await requestToPromise(index.getAll(range))
    } else {
      records = await requestToPromise(store.getAll())
    }
    if (!Array.isArray(records)) return []
    return records
      .filter((r) => r && r.userId === String(userId))
      .map((r) => ({
        namespace: r.namespace,
        key: r.key,
        value: r.value,
        updatedAt: r.updatedAt,
      }))
  } catch {
    return []
  }
}

export async function getOfflineLastUpdated(userId) {
  const snapshots = await readAllOfflineSnapshots(userId)
  let latest = null
  for (const snap of snapshots) {
    if (typeof snap.updatedAt === 'number' && Number.isFinite(snap.updatedAt)) {
      if (latest === null || snap.updatedAt > latest) latest = snap.updatedAt
    }
  }
  return latest
}

export async function deleteOfflineDataForUser(userId) {
  if (!userId) return
  if (activeUserId === userId) setCachedOfflineLastUpdated(null)
  const db = await openOfflineDb()
  if (!db) return

  try {
    const tx = db.transaction(OFFLINE_STORE_NAME, 'readwrite')
    const store = tx.objectStore(OFFLINE_STORE_NAME)
    let keysToDelete = []
    if (store.indexNames && store.indexNames.contains('by_user')) {
      const index = store.index('by_user')
      const range = typeof IDBKeyRange !== 'undefined' ? IDBKeyRange.only(String(userId)) : String(userId)
      keysToDelete = await requestToPromise(index.getAllKeys(range))
    } else {
      const all = await requestToPromise(store.getAll())
      keysToDelete = (all || []).filter((r) => r && r.userId === String(userId)).map((r) => r.id)
    }
    for (const id of keysToDelete || []) {
      store.delete(id)
    }
    await txDone(tx)
  } catch {
    // Best-effort cleanup.
  }
}

export async function clearAllOfflineData() {
  activeUserId = null
  setCachedOfflineLastUpdated(null)
  const db = await openOfflineDb()
  if (!db) return

  try {
    const tx = db.transaction(OFFLINE_STORE_NAME, 'readwrite')
    tx.objectStore(OFFLINE_STORE_NAME).clear()
    await txDone(tx)
  } catch {
    // Best-effort cleanup.
  }
}

// Minimal identity record so reopening the PWA offline after the 1-hour JWT
// access token expires can still display this user's own saved read-only view.
// Deleted immediately on sign-out (clearAllOfflineData / clearOfflineSession).
export async function saveOfflineSession(user) {
  if (!user?.id) return
  const db = await openOfflineDb()
  if (!db) return

  try {
    const tx = db.transaction(OFFLINE_STORE_NAME, 'readwrite')
    tx.objectStore(OFFLINE_STORE_NAME).put({
      id: AUTH_RECORD_ID,
      userId: AUTH_USER_KEY,
      namespace: 'session',
      key: 'current',
      value: { id: user.id, email: user.email || '' },
      updatedAt: Date.now(),
    })
    await txDone(tx)
  } catch {
    // Ignore storage errors.
  }
}

export async function readOfflineSession() {
  const db = await openOfflineDb()
  if (!db) return null

  try {
    const tx = db.transaction(OFFLINE_STORE_NAME, 'readonly')
    const record = await requestToPromise(tx.objectStore(OFFLINE_STORE_NAME).get(AUTH_RECORD_ID))
    if (!record?.value?.id) return null
    return { id: record.value.id, email: record.value.email || '' }
  } catch {
    return null
  }
}

export async function clearOfflineSession() {
  const db = await openOfflineDb()
  if (!db) return

  try {
    const tx = db.transaction(OFFLINE_STORE_NAME, 'readwrite')
    tx.objectStore(OFFLINE_STORE_NAME).delete(AUTH_RECORD_ID)
    await txDone(tx)
  } catch {
    // Ignore storage errors.
  }
}
