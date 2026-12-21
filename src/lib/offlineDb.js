// Per-user IndexedDB persistence for offline mode (Roadmap §2 + Offline drafts & sync).
//
// Database `'spesa-offline'` (v2) holds two object stores:
// - `'snapshots'`: last-seen online read caches keyed by `${userId}:${namespace}:${key}`
//   plus the minimal offline identity record (`__auth__:session:current`).
// - `'outbox'`: queued offline drafts (new bills and payments) keyed by client UUID
//   and indexed by `userId`.
//
// All data in both stores is deleted on sign-out (see signOut.js) so financial
// data never stays readable on a shared or borrowed device.

export const OFFLINE_DB_NAME = 'spesa-offline'
export const OFFLINE_STORE_NAME = 'snapshots'
export const OFFLINE_OUTBOX_STORE_NAME = 'outbox'
export const OFFLINE_DB_VERSION = 2
const AUTH_USER_KEY = '__auth__'
const AUTH_RECORD_ID = `${AUTH_USER_KEY}:session:current`

let activeUserId = null
let cachedLastUpdated = null
let offlineDataEpoch = 0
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
  offlineDataEpoch++
  setCachedOfflineLastUpdated(null)
}

export function getActiveOfflineUser() {
  return activeUserId
}

export function getOfflineDataEpoch() {
  return offlineDataEpoch
}

export function bumpOfflineDataEpoch() {
  offlineDataEpoch++
  return offlineDataEpoch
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
        if (!db.objectStoreNames.contains(OFFLINE_OUTBOX_STORE_NAME)) {
          const outbox = db.createObjectStore(OFFLINE_OUTBOX_STORE_NAME, { keyPath: 'id' })
          outbox.createIndex('by_user', 'userId', { unique: false })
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

async function readStoreByUser(db, storeName, userId) {
  if (!db.objectStoreNames.contains(storeName)) return []
  const tx = db.transaction(storeName, 'readonly')
  const store = tx.objectStore(storeName)
  let records
  if (store.indexNames && store.indexNames.contains('by_user')) {
    const index = store.index('by_user')
    const range = typeof IDBKeyRange !== 'undefined' ? IDBKeyRange.only(String(userId)) : String(userId)
    records = await requestToPromise(index.getAll(range))
  } else {
    records = await requestToPromise(store.getAll())
  }
  if (!Array.isArray(records)) return []
  return records.filter((r) => r && r.userId === String(userId))
}

function deleteStoreByUser(db, storeName, userId) {
  if (!db.objectStoreNames.contains(storeName)) return Promise.resolve()
  const uid = String(userId)
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite')
    const store = tx.objectStore(storeName)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'))

    if (store.indexNames && store.indexNames.contains('by_user')) {
      const index = store.index('by_user')
      const range = typeof IDBKeyRange !== 'undefined' ? IDBKeyRange.only(uid) : uid
      const req = index.getAllKeys(range)
      req.onsuccess = () => {
        const keys = req.result || []
        for (const id of keys) {
          store.delete(id)
        }
      }
      req.onerror = () => reject(req.error)
    } else {
      const req = store.getAll()
      req.onsuccess = () => {
        const all = req.result || []
        for (const r of all) {
          if (r && r.userId === uid) store.delete(r.id)
        }
      }
      req.onerror = () => reject(req.error)
    }
  })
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
    const records = await readStoreByUser(db, OFFLINE_STORE_NAME, userId)
    return records.map((r) => ({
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

// ---------------------------------------------------------------------------
// Outbox store: queued offline drafts (bills & payments), strictly per-user.
// Unlike read snapshots, putOutboxEntry returns a boolean so callers can
// surface a real error when storage is unavailable instead of losing a draft.
// ---------------------------------------------------------------------------
function compareOutboxFifo(a, b) {
  const aTime = String(a?.createdAt || '')
  const bTime = String(b?.createdAt || '')
  if (aTime !== bTime) return aTime < bTime ? -1 : 1
  const aId = String(a?.id || '')
  const bId = String(b?.id || '')
  return aId < bId ? -1 : aId > bId ? 1 : 0
}

export async function putOutboxEntry(entry) {
  if (!entry?.id || !entry?.userId || !entry?.groupId || !entry?.type) return false
  const db = await openOfflineDb()
  if (!db || !db.objectStoreNames.contains(OFFLINE_OUTBOX_STORE_NAME)) return false

  const normalized = {
    ...entry,
    id: String(entry.id),
    userId: String(entry.userId),
    groupId: String(entry.groupId),
  }

  try {
    const tx = db.transaction(OFFLINE_OUTBOX_STORE_NAME, 'readwrite')
    tx.objectStore(OFFLINE_OUTBOX_STORE_NAME).put(normalized)
    await txDone(tx)
    return true
  } catch {
    return false
  }
}

export async function readOutboxEntries(userId) {
  if (!userId) return []
  const db = await openOfflineDb()
  if (!db) return []

  try {
    const records = await readStoreByUser(db, OFFLINE_OUTBOX_STORE_NAME, userId)
    return records
      .filter((r) => r && r.id && r.groupId && r.type)
      .sort(compareOutboxFifo)
  } catch {
    return []
  }
}

export async function readOutboxEntry(userId, id) {
  if (!userId || !id) return null
  const db = await openOfflineDb()
  if (!db || !db.objectStoreNames.contains(OFFLINE_OUTBOX_STORE_NAME)) return null

  try {
    const tx = db.transaction(OFFLINE_OUTBOX_STORE_NAME, 'readonly')
    const record = await requestToPromise(tx.objectStore(OFFLINE_OUTBOX_STORE_NAME).get(String(id)))
    if (!record || record.userId !== String(userId)) return null
    return record
  } catch {
    return null
  }
}

export async function updateOutboxEntry(userId, id, patch) {
  if (!userId || !id || !patch) return null
  const db = await openOfflineDb()
  if (!db || !db.objectStoreNames.contains(OFFLINE_OUTBOX_STORE_NAME)) return null

  const uid = String(userId)
  const key = String(id)

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_OUTBOX_STORE_NAME, 'readwrite')
      const store = tx.objectStore(OFFLINE_OUTBOX_STORE_NAME)
      let result = null

      tx.oncomplete = () => resolve(result)
      tx.onerror = () => resolve(null)
      tx.onabort = () => resolve(null)

      const getReq = store.get(key)
      getReq.onsuccess = () => {
        const existing = getReq.result
        if (!existing || existing.userId !== uid) return
        const resolvedPatch = typeof patch === 'function' ? patch(existing) : patch
        if (!resolvedPatch) return
        const next = {
          ...existing,
          ...resolvedPatch,
          id: existing.id,
          userId: existing.userId,
          groupId: existing.groupId,
          type: existing.type,
          updatedAt: typeof resolvedPatch.updatedAt === 'number' ? resolvedPatch.updatedAt : Date.now(),
        }
        result = next
        store.put(next)
      }
      getReq.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function claimPendingOutboxEntry(userId, id, { nowMs = Date.now(), force = false } = {}) {
  return updateOutboxEntry(userId, id, (existing) => {
    if (existing.status !== 'pending') return null
    if (!force && typeof existing.nextRetryAt === 'number' && existing.nextRetryAt > nowMs) return null
    return { status: 'syncing' }
  })
}

function deleteOutboxEntryInternal(db, userId, id, { disallowSyncing = false } = {}) {
  const uid = String(userId)
  const key = String(id)
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_OUTBOX_STORE_NAME, 'readwrite')
      const store = tx.objectStore(OFFLINE_OUTBOX_STORE_NAME)
      let deleted = false

      tx.oncomplete = () => resolve(deleted)
      tx.onerror = () => resolve(false)
      tx.onabort = () => resolve(false)

      const getReq = store.get(key)
      getReq.onsuccess = () => {
        const existing = getReq.result
        if (!existing || existing.userId !== uid) return
        if (disallowSyncing && existing.status === 'syncing') return
        deleted = true
        store.delete(key)
      }
      getReq.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

export async function deleteOutboxEntry(userId, id) {
  if (!userId || !id) return
  const db = await openOfflineDb()
  if (!db || !db.objectStoreNames.contains(OFFLINE_OUTBOX_STORE_NAME)) return
  await deleteOutboxEntryInternal(db, userId, id, { disallowSyncing: false })
}

export async function deleteIdleOutboxEntry(userId, id) {
  if (!userId || !id) return false
  const db = await openOfflineDb()
  if (!db || !db.objectStoreNames.contains(OFFLINE_OUTBOX_STORE_NAME)) return false
  return deleteOutboxEntryInternal(db, userId, id, { disallowSyncing: true })
}

export async function countOutboxEntries(userId) {
  const entries = await readOutboxEntries(userId)
  let pending = 0
  let syncing = 0
  let failed = 0
  for (const e of entries) {
    if (e.status === 'failed') failed++
    else if (e.status === 'syncing') syncing++
    else pending++
  }
  return { total: entries.length, pending, syncing, failed }
}

export async function deleteOfflineDataForUser(userId) {
  if (!userId) return
  offlineDataEpoch++
  if (activeUserId === userId) setCachedOfflineLastUpdated(null)
  const db = await openOfflineDb()
  if (!db) return

  try {
    await deleteStoreByUser(db, OFFLINE_STORE_NAME, userId)
    await deleteStoreByUser(db, OFFLINE_OUTBOX_STORE_NAME, userId)
  } catch {
    // Best-effort cleanup.
  }
}

export async function clearAllOfflineData() {
  offlineDataEpoch++
  activeUserId = null
  setCachedOfflineLastUpdated(null)
  const db = await openOfflineDb()
  if (!db) return

  try {
    if (db.objectStoreNames.contains(OFFLINE_STORE_NAME)) {
      const tx = db.transaction(OFFLINE_STORE_NAME, 'readwrite')
      tx.objectStore(OFFLINE_STORE_NAME).clear()
      await txDone(tx)
    }
    if (db.objectStoreNames.contains(OFFLINE_OUTBOX_STORE_NAME)) {
      const tx = db.transaction(OFFLINE_OUTBOX_STORE_NAME, 'readwrite')
      tx.objectStore(OFFLINE_OUTBOX_STORE_NAME).clear()
      await txDone(tx)
    }
  } catch {
    // Best-effort cleanup.
  }
}

// Minimal identity record so reopening the PWA offline after the 1-hour JWT
// access token expires can still display this user's own saved view.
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
