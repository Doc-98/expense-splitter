import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ---------------------------------------------------------------------------
// Minimal in-memory IndexedDB fake (jsdom has none). Duplicated per spec file
// on purpose: only *.spec-blackbox.test.* files may be added.
// ---------------------------------------------------------------------------
function makeFakeIndexedDB() {
  const dbs = new Map()
  const ctl = { openMode: 'ok' } // 'ok' | 'throw' | 'error' | 'blocked'

  const rank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2)
  function cmp(a, b) {
    if (Array.isArray(a) && Array.isArray(b)) {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        const c = cmp(a[i], b[i])
        if (c) return c
      }
      return a.length - b.length
    }
    if (typeof a === typeof b && (typeof a === 'number' || typeof a === 'string')) {
      return a < b ? -1 : a > b ? 1 : 0
    }
    return rank(a) - rank(b)
  }
  const keyStr = (k) => JSON.stringify(k)

  class FakeKeyRange {
    constructor(lower, upper, lowerOpen = false, upperOpen = false) {
      this.lower = lower
      this.upper = upper
      this.lowerOpen = lowerOpen
      this.upperOpen = upperOpen
    }
    includes(k) {
      if (this.lower !== undefined) {
        const c = cmp(k, this.lower)
        if (c < 0 || (c === 0 && this.lowerOpen)) return false
      }
      if (this.upper !== undefined) {
        const c = cmp(k, this.upper)
        if (c > 0 || (c === 0 && this.upperOpen)) return false
      }
      return true
    }
    static only(v) {
      return new FakeKeyRange(v, v, false, false)
    }
    static bound(l, u, lo = false, uo = false) {
      return new FakeKeyRange(l, u, lo, uo)
    }
    static lowerBound(l, open = false) {
      return new FakeKeyRange(l, undefined, open, false)
    }
    static upperBound(u, open = false) {
      return new FakeKeyRange(undefined, u, false, open)
    }
  }

  const matches = (q, k) => {
    if (q === undefined || q === null) return true
    if (q instanceof FakeKeyRange) return q.includes(k)
    return cmp(k, q) === 0
  }

  class Target {
    constructor() {
      this._l = {}
    }
    addEventListener(type, fn) {
      ;(this._l[type] ||= []).push(fn)
    }
    removeEventListener(type, fn) {
      this._l[type] = (this._l[type] || []).filter((f) => f !== fn)
    }
    dispatch(type, extra = {}) {
      const ev = { type, target: this, ...extra }
      const h = this['on' + type]
      if (typeof h === 'function') h.call(this, ev)
      for (const f of [...(this._l[type] || [])]) f.call(this, ev)
    }
  }

  class Request extends Target {
    constructor(source, tx) {
      super()
      this.result = undefined
      this.error = null
      this.readyState = 'pending'
      this.source = source
      this.transaction = tx
    }
  }

  class Tx extends Target {
    constructor(db, storeNames, mode) {
      super()
      this.db = db
      this.mode = mode
      this._names = storeNames
      this._pending = 0
      this._finished = false
      this.error = null
    }
    objectStore(name) {
      const data = this.db._rec.stores.get(name)
      if (!data || (this.mode !== 'versionchange' && !this._names.includes(name))) {
        throw new DOMException('No such store: ' + name, 'NotFoundError')
      }
      return new Store(data, name, this)
    }
    _schedule() {
      setTimeout(() => {
        if (!this._finished && this._pending === 0) {
          this._finished = true
          this.dispatch('complete')
        }
      }, 0)
    }
    abort() {
      if (this._finished) return
      this._finished = true
      this.dispatch('abort')
    }
    // Run `compute` now (so writes apply in call order) and deliver the
    // outcome asynchronously.
    _request(source, compute) {
      const req = new Request(source, this)
      let failure = null
      try {
        req.result = compute()
      } catch (e) {
        failure = e
      }
      this._pending++
      queueMicrotask(() => {
        try {
          req.readyState = 'done'
          if (failure) {
            req.error = failure
            req.dispatch('error')
            this.error = failure
            if (!this._finished) {
              this._finished = true
              this.dispatch('error')
              this.dispatch('abort')
            }
          } else {
            req.dispatch('success')
          }
        } finally {
          this._pending--
          this._schedule()
        }
      })
      return req
    }
  }

  const keyOf = (data, value, explicit) => {
    if (data.keyPath) {
      const kp = data.keyPath
      const get = (p) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), value)
      const k = Array.isArray(kp) ? kp.map(get) : get(kp)
      if (k === undefined || (Array.isArray(k) && k.includes(undefined))) {
        if (data.autoIncrement) return data.nextKey++
        throw new DOMException('DataError: no key', 'DataError')
      }
      return k
    }
    if (explicit !== undefined) return explicit
    if (data.autoIncrement) return data.nextKey++
    throw new DOMException('DataError: no key', 'DataError')
  }

  const entriesOf = (data) =>
    [...data.records.values()].sort((a, b) => cmp(a.key, b.key)).map((r) => ({ k: r.key, pk: r.key, v: r.value }))

  const indexEntries = (data, idx) => {
    const get = (p, v) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), v)
    return [...data.records.values()]
      .map((r) => ({
        k: Array.isArray(idx.keyPath) ? idx.keyPath.map((p) => get(p, r.value)) : get(idx.keyPath, r.value),
        pk: r.key,
        v: r.value,
      }))
      .filter((e) => e.k !== undefined)
      .sort((a, b) => cmp(a.k, b.k) || cmp(a.pk, b.pk))
  }

  function openCursorOn(tx, source, getEntries, store, keysOnly, direction = 'next') {
    const req = new Request(source, tx)
    let entries = null
    let i = 0
    const cursor = {
      get key() {
        return entries[i].k
      },
      get primaryKey() {
        return entries[i].pk
      },
      get value() {
        return keysOnly ? undefined : structuredClone(entries[i].v)
      },
      direction,
      source,
      continue() {
        i++
        emit()
      },
      advance(n) {
        i += n
        emit()
      },
      delete() {
        return tx._request(cursor, () => {
          store._data.records.delete(keyStr(entries[i].pk))
        })
      },
      update(v) {
        return tx._request(cursor, () => {
          store._data.records.set(keyStr(entries[i].pk), { key: entries[i].pk, value: structuredClone(v) })
          return entries[i].pk
        })
      },
    }
    function emit() {
      tx._pending++
      queueMicrotask(() => {
        try {
          if (!entries) {
            entries = getEntries()
            if (direction === 'prev' || direction === 'prevunique') entries = entries.reverse()
          }
          req.readyState = 'done'
          req.result = i < entries.length ? cursor : null
          req.dispatch('success')
        } finally {
          tx._pending--
          tx._schedule()
        }
      })
    }
    emit()
    return req
  }

  class Index {
    constructor(data, idx, store, tx) {
      this._data = data
      this._idx = idx
      this._store = store
      this._tx = tx
      this.name = idx.name
      this.keyPath = idx.keyPath
      this.unique = !!idx.unique
      this.objectStore = store
    }
    _e(q) {
      return indexEntries(this._data, this._idx).filter((e) => matches(q, e.k))
    }
    get(q) {
      return this._tx._request(this, () => {
        const e = this._e(q)[0]
        return e ? structuredClone(e.v) : undefined
      })
    }
    getKey(q) {
      return this._tx._request(this, () => this._e(q)[0]?.pk)
    }
    getAll(q, count) {
      return this._tx._request(this, () => this._e(q).slice(0, count || undefined).map((e) => structuredClone(e.v)))
    }
    getAllKeys(q, count) {
      return this._tx._request(this, () => this._e(q).slice(0, count || undefined).map((e) => e.pk))
    }
    count(q) {
      return this._tx._request(this, () => this._e(q).length)
    }
    openCursor(q, dir) {
      return openCursorOn(this._tx, this, () => this._e(q), this._store, false, dir)
    }
    openKeyCursor(q, dir) {
      return openCursorOn(this._tx, this, () => this._e(q), this._store, true, dir)
    }
  }

  class Store {
    constructor(data, name, tx) {
      this._data = data
      this._tx = tx
      this.name = name
      this.keyPath = data.keyPath
      this.autoIncrement = data.autoIncrement
      this.transaction = tx
      this.indexNames = {
        contains: (n) => data.indexes.has(n),
        item: (i) => [...data.indexes.keys()][i] ?? null,
        get length() {
          return data.indexes.size
        },
      }
    }
    _put(value, explicit, noOverwrite) {
      return this._tx._request(this, () => {
        const key = keyOf(this._data, value, explicit)
        const ks = keyStr(key)
        if (noOverwrite && this._data.records.has(ks)) throw new DOMException('Key exists', 'ConstraintError')
        this._data.records.set(ks, { key, value: structuredClone(value) })
        return key
      })
    }
    put(value, key) {
      return this._put(value, key, false)
    }
    add(value, key) {
      return this._put(value, key, true)
    }
    get(q) {
      return this._tx._request(this, () => {
        const e = entriesOf(this._data).find((x) => matches(q, x.k))
        return e ? structuredClone(e.v) : undefined
      })
    }
    getKey(q) {
      return this._tx._request(this, () => entriesOf(this._data).find((x) => matches(q, x.k))?.k)
    }
    getAll(q, count) {
      return this._tx._request(this, () =>
        entriesOf(this._data)
          .filter((x) => matches(q, x.k))
          .slice(0, count || undefined)
          .map((x) => structuredClone(x.v)),
      )
    }
    getAllKeys(q, count) {
      return this._tx._request(this, () =>
        entriesOf(this._data)
          .filter((x) => matches(q, x.k))
          .slice(0, count || undefined)
          .map((x) => x.k),
      )
    }
    delete(q) {
      return this._tx._request(this, () => {
        for (const x of entriesOf(this._data)) {
          if (matches(q, x.k)) this._data.records.delete(keyStr(x.k))
        }
      })
    }
    clear() {
      return this._tx._request(this, () => {
        this._data.records.clear()
      })
    }
    count(q) {
      return this._tx._request(this, () => entriesOf(this._data).filter((x) => matches(q, x.k)).length)
    }
    openCursor(q, dir) {
      return openCursorOn(this._tx, this, () => entriesOf(this._data).filter((x) => matches(q, x.k)), this, false, dir)
    }
    openKeyCursor(q, dir) {
      return openCursorOn(this._tx, this, () => entriesOf(this._data).filter((x) => matches(q, x.k)), this, true, dir)
    }
    createIndex(name, keyPath, opts = {}) {
      this._data.indexes.set(name, { name, keyPath, unique: !!opts.unique })
      return new Index(this._data, this._data.indexes.get(name), this, this._tx)
    }
    index(name) {
      const idx = this._data.indexes.get(name)
      if (!idx) throw new DOMException('No such index', 'NotFoundError')
      return new Index(this._data, idx, this, this._tx)
    }
  }

  class DB extends Target {
    constructor(name, rec) {
      super()
      this.name = name
      this._rec = rec
      this._closed = false
      this._upgradeTx = null
      const self = this
      this.objectStoreNames = {
        contains: (n) => rec.stores.has(n),
        item: (i) => [...rec.stores.keys()][i] ?? null,
        get length() {
          return rec.stores.size
        },
        [Symbol.iterator]: () => [...self._rec.stores.keys()][Symbol.iterator](),
      }
    }
    get version() {
      return this._rec.version
    }
    createObjectStore(name, opts = {}) {
      if (!this._upgradeTx) throw new DOMException('Not in upgrade', 'InvalidStateError')
      const data = {
        keyPath: opts.keyPath ?? null,
        autoIncrement: !!opts.autoIncrement,
        nextKey: 1,
        indexes: new Map(),
        records: new Map(),
      }
      this._rec.stores.set(name, data)
      return new Store(data, name, this._upgradeTx)
    }
    deleteObjectStore(name) {
      this._rec.stores.delete(name)
    }
    transaction(names, mode = 'readonly') {
      if (this._closed) throw new DOMException('closed', 'InvalidStateError')
      const list = Array.isArray(names) ? names : typeof names === 'string' ? [names] : [...names]
      for (const n of list) if (!this._rec.stores.has(n)) throw new DOMException('No such store: ' + n, 'NotFoundError')
      const tx = new Tx(this, list, mode)
      tx._schedule()
      return tx
    }
    close() {
      this._closed = true
    }
  }

  const fakeIndexedDB = {
    open(name, version) {
      if (ctl.openMode === 'throw') throw new DOMException('indexedDB.open is not allowed', 'SecurityError')
      const req = new Request(null, null)
      setTimeout(() => {
        if (ctl.openMode === 'error') {
          req.error = new DOMException('open failed', 'UnknownError')
          req.dispatch('error')
          return
        }
        if (ctl.openMode === 'blocked') {
          req.dispatch('blocked')
          req.error = new DOMException('blocked', 'AbortError')
          req.dispatch('error')
          return
        }
        let rec = dbs.get(name)
        const old = rec ? rec.version : 0
        const v = version ?? (rec ? rec.version : 1)
        if (!rec) {
          rec = { version: 0, stores: new Map() }
          dbs.set(name, rec)
        }
        const db = new DB(name, rec)
        req.result = db
        req.readyState = 'done'
        if (v > old) {
          const utx = new Tx(db, [], 'versionchange')
          db._upgradeTx = utx
          req.transaction = utx
          rec.version = v
          utx.addEventListener('complete', () => {
            db._upgradeTx = null
            req.dispatch('success')
          })
          req.dispatch('upgradeneeded', { oldVersion: old, newVersion: v })
          utx._schedule()
        } else {
          req.dispatch('success')
        }
      }, 0)
      return req
    },
    deleteDatabase(name) {
      const req = new Request(null, null)
      setTimeout(() => {
        dbs.delete(name)
        req.readyState = 'done'
        req.dispatch('success')
      }, 0)
      return req
    },
    databases() {
      return Promise.resolve([...dbs.entries()].map(([name, rec]) => ({ name, version: rec.version })))
    },
    cmp,
  }

  // Raw inspection helpers, independent of the module under test.
  const rawAll = () => {
    const out = []
    for (const [dbName, rec] of dbs.entries()) {
      for (const [storeName, data] of rec.stores.entries()) {
        for (const r of data.records.values()) out.push({ db: dbName, store: storeName, key: r.key, value: r.value })
      }
    }
    return out
  }
  const rawSnapshots = () => rawAll().filter((r) => r.db === 'spesa-offline' && r.store === 'snapshots')

  return { indexedDB: fakeIndexedDB, IDBKeyRange: FakeKeyRange, ctl, rawAll, rawSnapshots, dbs }
}

let fake
function installFake() {
  fake = makeFakeIndexedDB()
  vi.stubGlobal('indexedDB', fake.indexedDB)
  vi.stubGlobal('IDBKeyRange', fake.IDBKeyRange)
  return fake
}

async function load() {
  vi.resetModules()
  return import('./offlineDb')
}

beforeEach(() => {
  sessionStorage.clear()
  installFake()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const A = 'user-a-1111'
const B = 'user-b-2222'

describe('offlineDb constants', () => {
  it('exposes the documented database and store names', async () => {
    const m = await load()
    expect(m.OFFLINE_DB_NAME).toBe('spesa-offline')
    expect(m.OFFLINE_STORE_NAME).toBe('snapshots')
  })
})

describe('offlineDb snapshots', () => {
  it('round-trips a value with an explicit updatedAt', async () => {
    const m = await load()
    await m.writeOfflineSnapshot(A, 'spesa-cache-groups-list', 'all', [{ id: 'g1', name: 'Flat' }], 1_700_000_000_000)
    const got = await m.readOfflineSnapshot(A, 'spesa-cache-groups-list', 'all')
    expect(got).toEqual({ value: [{ id: 'g1', name: 'Flat' }], updatedAt: 1_700_000_000_000 })
  })

  it('defaults updatedAt to roughly now', async () => {
    const m = await load()
    const before = Date.now()
    await m.writeOfflineSnapshot(A, 'ns', 'k', { a: 1 })
    const after = Date.now()
    const got = await m.readOfflineSnapshot(A, 'ns', 'k')
    expect(got.updatedAt).toBeGreaterThanOrEqual(before)
    expect(got.updatedAt).toBeLessThanOrEqual(after + 50)
  })

  it('returns null for a snapshot that was never written', async () => {
    const m = await load()
    expect(await m.readOfflineSnapshot(A, 'ns', 'missing')).toBeNull()
  })

  it('overwrites an existing snapshot with the same user/namespace/key', async () => {
    const m = await load()
    await m.writeOfflineSnapshot(A, 'ns', 'k', { v: 1 }, 100)
    await m.writeOfflineSnapshot(A, 'ns', 'k', { v: 2 }, 200)
    expect(await m.readOfflineSnapshot(A, 'ns', 'k')).toEqual({ value: { v: 2 }, updatedAt: 200 })
    expect(await m.readAllOfflineSnapshots(A)).toHaveLength(1)
  })

  it('round-trips Map and Set values faithfully', async () => {
    const m = await load()
    const value = {
      byGroup: new Map([
        ['g1', { n: 1 }],
        ['g2', { n: 2 }],
      ]),
      ids: new Set(['a', 'b']),
    }
    await m.writeOfflineSnapshot(A, 'spesa-cache-stats-account', 'k', value, 5)
    const got = await m.readOfflineSnapshot(A, 'spesa-cache-stats-account', 'k')
    expect(Object.prototype.toString.call(got.value.byGroup)).toBe('[object Map]')
    expect(got.value.byGroup.get('g2')).toEqual({ n: 2 })
    expect(Object.prototype.toString.call(got.value.ids)).toBe('[object Set]')
    expect([...got.value.ids].sort()).toEqual(['a', 'b'])
  })

  it('readAllOfflineSnapshots returns {namespace,key,value,updatedAt} for that user only', async () => {
    const m = await load()
    await m.writeOfflineSnapshot(A, 'ns1', 'k1', 'one', 10)
    await m.writeOfflineSnapshot(A, 'ns2', 'k2', 'two', 20)
    await m.writeOfflineSnapshot(B, 'ns1', 'k1', 'other', 30)
    const all = await m.readAllOfflineSnapshots(A)
    expect(all).toHaveLength(2)
    expect(all).toEqual(
      expect.arrayContaining([
        { namespace: 'ns1', key: 'k1', value: 'one', updatedAt: 10 },
        { namespace: 'ns2', key: 'k2', value: 'two', updatedAt: 20 },
      ]),
    )
  })

  it('readAllOfflineSnapshots is an empty array when the user has nothing', async () => {
    const m = await load()
    expect(await m.readAllOfflineSnapshots(A)).toEqual([])
  })

  it('getOfflineLastUpdated is the max updatedAt, or null when none', async () => {
    const m = await load()
    expect(await m.getOfflineLastUpdated(A)).toBeNull()
    await m.writeOfflineSnapshot(A, 'ns', 'k1', 1, 100)
    await m.writeOfflineSnapshot(A, 'ns', 'k2', 2, 900)
    await m.writeOfflineSnapshot(A, 'ns', 'k3', 3, 400)
    expect(await m.getOfflineLastUpdated(A)).toBe(900)
  })

  it('stores records physically keyed by userId:namespace:key and carrying userId', async () => {
    const m = await load()
    await m.writeOfflineSnapshot(A, 'spesa-cache-bill-view', 'bill-9', { x: 1 }, 7)
    const raw = fake.rawSnapshots()
    expect(raw.some((r) => r.key === `${A}:spesa-cache-bill-view:bill-9`)).toBe(true)
    expect(raw.some((r) => r.value && r.value.userId === A)).toBe(true)
  })

  it('only ever creates the spesa-offline database', async () => {
    const m = await load()
    await m.writeOfflineSnapshot(A, 'ns', 'k', 1, 1)
    expect([...fake.dbs.keys()]).toEqual(['spesa-offline'])
    expect(fake.dbs.get('spesa-offline').stores.has('snapshots')).toBe(true)
  })

  it('treats a junk record in the store as a cache miss, not a crash', async () => {
    const m = await load()
    await m.writeOfflineSnapshot(A, 'ns', 'k', 'good', 1)
    fake.dbs.get('spesa-offline').stores.get('snapshots').records.set('"junk"', { key: 'junk', value: { weird: true } })
    await expect(m.readAllOfflineSnapshots(A)).resolves.toEqual(
      expect.arrayContaining([{ namespace: 'ns', key: 'k', value: 'good', updatedAt: 1 }]),
    )
    await expect(m.readOfflineSnapshot(A, 'ns', 'nope')).resolves.toBeNull()
  })
})

describe('offlineDb user isolation', () => {
  it("never returns user A's data for user B", async () => {
    const m = await load()
    await m.writeOfflineSnapshot(A, 'ns', 'k', { secret: 'a-only' }, 500)
    expect(await m.readOfflineSnapshot(B, 'ns', 'k')).toBeNull()
    expect(await m.readAllOfflineSnapshots(B)).toEqual([])
    expect(await m.getOfflineLastUpdated(B)).toBeNull()
  })

  it('keeps the same namespace/key separate per user', async () => {
    const m = await load()
    await m.writeOfflineSnapshot(A, 'ns', 'k', 'A-value', 1)
    await m.writeOfflineSnapshot(B, 'ns', 'k', 'B-value', 2)
    expect((await m.readOfflineSnapshot(A, 'ns', 'k')).value).toBe('A-value')
    expect((await m.readOfflineSnapshot(B, 'ns', 'k')).value).toBe('B-value')
  })

  it("deleteOfflineDataForUser(A) removes A's records and leaves B's intact", async () => {
    const m = await load()
    await m.writeOfflineSnapshot(A, 'ns', 'k1', 1, 1)
    await m.writeOfflineSnapshot(A, 'ns', 'k2', 2, 2)
    await m.writeOfflineSnapshot(B, 'ns', 'k1', 'keep', 3)
    await m.deleteOfflineDataForUser(A)
    expect(await m.readAllOfflineSnapshots(A)).toEqual([])
    expect(await m.readOfflineSnapshot(B, 'ns', 'k1')).toEqual({ value: 'keep', updatedAt: 3 })
    expect(fake.rawSnapshots()).toHaveLength(1)
  })

  it('clearAllOfflineData removes every user, leaving no raw records', async () => {
    const m = await load()
    await m.writeOfflineSnapshot(A, 'ns', 'k', 1, 1)
    await m.writeOfflineSnapshot(B, 'ns', 'k', 2, 2)
    await m.saveOfflineSession({ id: A, email: 'a@example.test' })
    await m.clearAllOfflineData()
    expect(fake.rawAll()).toEqual([])
    expect(await m.readAllOfflineSnapshots(A)).toEqual([])
    expect(await m.readAllOfflineSnapshots(B)).toEqual([])
    expect(await m.readOfflineSession()).toBeNull()
  })
})

describe('offlineDb offline session', () => {
  it('returns null when no session was saved', async () => {
    const m = await load()
    expect(await m.readOfflineSession()).toBeNull()
  })

  it('persists only { id, email } and never tokens or other user fields', async () => {
    const m = await load()
    await m.saveOfflineSession({
      id: A,
      email: 'a@example.test',
      phone: '+15550100',
      app_metadata: { provider: 'email' },
      user_metadata: { full_name: 'Alice Invented' },
      access_token: 'ACCESS-TOKEN-SENTINEL',
      refresh_token: 'REFRESH-TOKEN-SENTINEL',
    })
    expect(await m.readOfflineSession()).toEqual({ id: A, email: 'a@example.test' })
    const dump = JSON.stringify(fake.rawAll())
    expect(dump).not.toContain('ACCESS-TOKEN-SENTINEL')
    expect(dump).not.toContain('REFRESH-TOKEN-SENTINEL')
    expect(dump).not.toContain('+15550100')
    expect(dump).not.toContain('Alice Invented')
  })

  it('clearOfflineSession removes it', async () => {
    const m = await load()
    await m.saveOfflineSession({ id: A, email: 'a@example.test' })
    await m.clearOfflineSession()
    expect(await m.readOfflineSession()).toBeNull()
  })

  it('survives a fresh module load (it is persisted, not in memory)', async () => {
    const m = await load()
    await m.saveOfflineSession({ id: A, email: 'a@example.test' })
    const m2 = await load()
    expect(await m2.readOfflineSession()).toEqual({ id: A, email: 'a@example.test' })
  })
})

describe('offlineDb last-updated publishing and active user', () => {
  it('setActiveOfflineUser / getActiveOfflineUser round-trip', async () => {
    const m = await load()
    m.setActiveOfflineUser(A)
    expect(m.getActiveOfflineUser()).toBe(A)
    m.setActiveOfflineUser(null)
    expect(m.getActiveOfflineUser() ?? null).toBeNull()
  })

  it('getCachedOfflineLastUpdated is null before anything is written', async () => {
    const m = await load()
    expect(m.getCachedOfflineLastUpdated()).toBeNull()
  })

  it('a write for the active user notifies subscribers and updates the cached value', async () => {
    const m = await load()
    m.setActiveOfflineUser(A)
    const listener = vi.fn()
    m.subscribeOfflineLastUpdated(listener)
    await m.writeOfflineSnapshot(A, 'ns', 'k', 1, 4242)
    expect(listener).toHaveBeenCalled()
    expect(m.getCachedOfflineLastUpdated()).toBe(4242)
  })

  it('unsubscribe stops notifications', async () => {
    const m = await load()
    m.setActiveOfflineUser(A)
    const listener = vi.fn()
    const unsubscribe = m.subscribeOfflineLastUpdated(listener)
    unsubscribe()
    await m.writeOfflineSnapshot(A, 'ns', 'k', 1, 99)
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('offlineDb graceful degradation', () => {
  const withTimeout = (p) =>
    Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('did not settle within 2s')), 2000))])

  async function exerciseEverything(m) {
    await withTimeout(m.writeOfflineSnapshot(A, 'ns', 'k', { a: 1 }, 1))
    expect(await withTimeout(m.readOfflineSnapshot(A, 'ns', 'k'))).toBeNull()
    expect(await withTimeout(m.readAllOfflineSnapshots(A))).toEqual([])
    expect(await withTimeout(m.getOfflineLastUpdated(A))).toBeNull()
    await withTimeout(m.saveOfflineSession({ id: A, email: 'a@example.test' }))
    expect(await withTimeout(m.readOfflineSession())).toBeNull()
    await withTimeout(m.clearOfflineSession())
    await withTimeout(m.deleteOfflineDataForUser(A))
    await withTimeout(m.clearAllOfflineData())
  }

  it('works as no-ops when indexedDB is undefined', async () => {
    vi.stubGlobal('indexedDB', undefined)
    const m = await load()
    await exerciseEverything(m)
  })

  it('works as no-ops when indexedDB.open throws synchronously', async () => {
    fake.ctl.openMode = 'throw'
    const m = await load()
    await exerciseEverything(m)
  })

  it('works as no-ops when opening the database errors', async () => {
    fake.ctl.openMode = 'error'
    const m = await load()
    await exerciseEverything(m)
  })

  it('works as no-ops when opening is blocked', async () => {
    fake.ctl.openMode = 'blocked'
    const m = await load()
    await exerciseEverything(m)
  })

  it('still resolves on repeated calls after an open failure', async () => {
    fake.ctl.openMode = 'error'
    const m = await load()
    await m.writeOfflineSnapshot(A, 'ns', 'k', 1, 1)
    expect(await m.readOfflineSnapshot(A, 'ns', 'k')).toBeNull()
  })
})
