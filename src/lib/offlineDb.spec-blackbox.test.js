// Black-box tests for docs/brief/offline-drafts-sync.md, B1.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import {
  OFFLINE_DB_NAME,
  OFFLINE_DB_VERSION,
  OFFLINE_OUTBOX_STORE_NAME,
  OFFLINE_STORE_NAME,
  clearAllOfflineData,
  countOutboxEntries,
  deleteOfflineDataForUser,
  deleteOutboxEntry,
  putOutboxEntry,
  readOfflineSnapshot,
  readOutboxEntries,
  readOutboxEntry,
  setActiveOfflineUser,
  updateOutboxEntry,
  writeOfflineSnapshot,
} from './offlineDb'

const originalIndexedDb = globalThis.indexedDB
let fake

beforeEach(() => {
  fake = createFakeIndexedDb()
  globalThis.indexedDB = fake
  setActiveOfflineUser(null)
})
afterEach(() => {
  globalThis.indexedDB = originalIndexedDb
  setActiveOfflineUser(null)
})

const entry = (id, userId, createdAt, extra = {}) => ({
  id,
  userId,
  groupId: 'g1',
  type: 'create_bill',
  status: 'pending',
  createdAt,
  attempts: 0,
  payload: { title: id },
  ...extra,
})
const ids = (list) => list.map((e) => e.id)
const T1 = '2026-12-01T10:00:00.000Z'
const T2 = '2026-12-02T10:00:00.000Z'

describe('B1 constants and schema', () => {
  it('exports spesa-offline v2 with snapshots and outbox stores', () => {
    expect(OFFLINE_DB_NAME).toBe('spesa-offline')
    expect(OFFLINE_DB_VERSION).toBe(2)
    expect(OFFLINE_STORE_NAME).toBe('snapshots')
    expect(OFFLINE_OUTBOX_STORE_NAME).toBe('outbox')
  })

  it('creates the outbox store with a by_user index on userId', async () => {
    await putOutboxEntry(entry('a', 'u1', T1))
    const stores = fake._databases.get('spesa-offline')
    expect([...stores.keys()]).toEqual(expect.arrayContaining(['snapshots', 'outbox']))
    expect(stores.get('outbox').indexes.get('by_user')).toBe('userId')
  })

  it('upgrading a v1 database keeps existing snapshots and adds the outbox', async () => {
    const snapshots = {
      storeMap: new Map([['u1:ns:k', { id: 'u1:ns:k', userId: 'u1', namespace: 'ns', key: 'k', value: 1 }]]),
      indexes: new Map([['by_user', 'userId']]),
    }
    fake._databases.set('spesa-offline', new Map([['snapshots', snapshots]]))
    const open = fake.open.bind(fake)
    const versions = []
    fake.open = (name, version) => {
      versions.push(version)
      const req = open(name, version)
      // The shared fake only upgrades brand-new databases; emulate the 1 -> 2 upgrade.
      let handler = null
      Object.defineProperty(req, 'onsuccess', {
        set: (fn) => (handler = fn),
        get: () => (event) => {
          req.onupgradeneeded?.({ target: req, oldVersion: 1, newVersion: 2 })
          handler?.(event)
        },
      })
      return req
    }
    expect(await putOutboxEntry(entry('a', 'u1', T1))).toBe(true)
    expect(versions[0]).toBe(2)
    expect(fake._databases.get('spesa-offline').get('snapshots').storeMap.size).toBe(1)
  })
})

describe('B1.2 putOutboxEntry', () => {
  it('returns true when committed and the entry can be read back', async () => {
    expect(await putOutboxEntry(entry('a', 'u1', T1))).toBe(true)
    expect(await readOutboxEntry('u1', 'a')).toMatchObject({ id: 'a', userId: 'u1' })
  })

  it('returns false with no indexedDB', async () => {
    globalThis.indexedDB = undefined
    expect(await putOutboxEntry(entry('a', 'u1', T1))).toBe(false)
  })

  it.each(['throw', 'error', 'blocked'])('returns false when open fails (%s)', async (openMode) => {
    globalThis.indexedDB = createFakeIndexedDb({ openMode })
    expect(await putOutboxEntry(entry('a', 'u1', T1))).toBe(false)
  })

  function withBrokenWrites(makeStore) {
    const broken = createFakeIndexedDb()
    const open = broken.open.bind(broken)
    broken.open = (name, version) => {
      const req = open(name, version)
      let handler = null
      Object.defineProperty(req, 'onsuccess', {
        set: (fn) => (handler = fn),
        get: () => (event) => {
          req.result.transaction = () => {
            const tx = { oncomplete: null, onerror: null, onabort: null, error: null }
            tx.objectStore = () => makeStore(tx)
            return tx
          }
          handler?.(event)
        },
      })
      return req
    }
    return broken
  }

  it('returns false when the write throws (quota)', async () => {
    globalThis.indexedDB = withBrokenWrites(() => ({
      put: () => {
        throw new DOMException('quota', 'QuotaExceededError')
      },
    }))
    expect(await putOutboxEntry(entry('a', 'u1', T1))).toBe(false)
  })

  it('returns false when the transaction aborts instead of committing', async () => {
    globalThis.indexedDB = withBrokenWrites((tx) => ({
      put: () => {
        const request = {}
        setTimeout(() => {
          tx.error = new DOMException('quota', 'QuotaExceededError')
          tx.onabort?.({ target: tx })
        }, 0)
        return request
      },
    }))
    expect(await putOutboxEntry(entry('a', 'u1', T1))).toBe(false)
  })
})

describe('B1.3 isolation and ordering', () => {
  it('returns only that user\'s entries, FIFO by createdAt then id', async () => {
    await putOutboxEntry(entry('c', 'u1', T2))
    await putOutboxEntry(entry('b', 'u1', T1))
    await putOutboxEntry(entry('a', 'u1', T1))
    await putOutboxEntry(entry('z', 'u2', T1))
    expect(ids(await readOutboxEntries('u1'))).toEqual(['a', 'b', 'c'])
    expect(ids(await readOutboxEntries('u2'))).toEqual(['z'])
    expect(await readOutboxEntries('nobody')).toEqual([])
    expect(await readOutboxEntry('u2', 'a')).toBeNull()
  })

  it('refuses to update or delete another user\'s entry', async () => {
    await putOutboxEntry(entry('a', 'u1', T1))
    expect(await updateOutboxEntry('u2', 'a', { status: 'failed' })).toBeNull()
    await deleteOutboxEntry('u2', 'a')
    expect(await readOutboxEntry('u1', 'a')).toMatchObject({ status: 'pending' })
  })

  it('lets the owner update and delete', async () => {
    await putOutboxEntry(entry('a', 'u1', T1))
    expect(await updateOutboxEntry('u1', 'a', { status: 'failed' })).toMatchObject({ id: 'a', status: 'failed' })
    await deleteOutboxEntry('u1', 'a')
    expect(await readOutboxEntry('u1', 'a')).toBeNull()
  })

  it('counts by status', async () => {
    await putOutboxEntry(entry('a', 'u1', T1))
    await putOutboxEntry(entry('b', 'u1', T1))
    await putOutboxEntry(entry('c', 'u1', T1, { status: 'syncing' }))
    await putOutboxEntry(entry('d', 'u1', T1, { status: 'failed' }))
    await putOutboxEntry(entry('e', 'u2', T1))
    expect(await countOutboxEntries('u1')).toEqual({ total: 4, pending: 2, syncing: 1, failed: 1 })
    expect(await countOutboxEntries('nobody')).toEqual({ total: 0, pending: 0, syncing: 0, failed: 0 })
  })
})

describe('B1.4 wiping', () => {
  async function seed() {
    for (const u of ['u1', 'u2']) {
      await writeOfflineSnapshot(u, 'ns', 'k', { u }, 1000)
      await putOutboxEntry(entry(`draft-${u}`, u, T1))
    }
  }

  it('deleteOfflineDataForUser clears that user\'s snapshots and drafts only', async () => {
    await seed()
    await deleteOfflineDataForUser('u1')
    expect(await readOfflineSnapshot('u1', 'ns', 'k')).toBeNull()
    expect(await readOutboxEntries('u1')).toEqual([])
    expect(await readOfflineSnapshot('u2', 'ns', 'k')).not.toBeNull()
    expect(ids(await readOutboxEntries('u2'))).toEqual(['draft-u2'])
  })

  it('clearAllOfflineData clears both stores', async () => {
    await seed()
    await clearAllOfflineData()
    for (const u of ['u1', 'u2']) {
      expect(await readOfflineSnapshot(u, 'ns', 'k')).toBeNull()
      expect(await readOutboxEntries(u)).toEqual([])
    }
  })
})
