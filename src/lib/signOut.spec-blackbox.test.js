import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSignOut } = vi.hoisted(() => ({ mockSignOut: vi.fn() }))

vi.mock('../supabaseClient', () => ({
  supabase: {
    auth: {
      signOut: mockSignOut,
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    },
  },
}))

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

const A = 'user-a-1111'
const B = 'user-b-2222'

async function load() {
  vi.resetModules()
  const db = await import('./offlineDb')
  const signOut = await import('./signOut')
  const { billViewCache } = await import('./billViewCache')
  const { groupHistoryCache } = await import('./groupHistoryCache')
  const personal = await import('./personalGroupCache')
  return { db, signOut, billViewCache, groupHistoryCache, personal }
}

async function seed(ctx) {
  await ctx.db.writeOfflineSnapshot(A, 'spesa-cache-bill-view', 'bill-1', { title: 'Groceries' }, 1000)
  await ctx.db.writeOfflineSnapshot(A, 'spesa-cache-group-history', 'g1', { payments: [] }, 2000)
  await ctx.db.writeOfflineSnapshot(B, 'spesa-cache-bill-view', 'bill-2', { title: 'Rent' }, 3000)
  await ctx.db.saveOfflineSession({ id: A, email: 'a@example.test' })
  ctx.personal.setCachedPersonalGroupId('personal-A')
  ctx.billViewCache.set('bill-1', { title: 'Groceries' })
  ctx.groupHistoryCache.set('g1', { payments: [] })
  sessionStorage.setItem('spesa-cache-groups-list', JSON.stringify([['all', [{ id: 'g1' }]]]))
}

function setOnline(value) {
  Object.defineProperty(navigator, 'onLine', { value, configurable: true })
}

beforeEach(() => {
  sessionStorage.clear()
  installFake()
  mockSignOut.mockReset()
  mockSignOut.mockResolvedValue({ error: null })
  setOnline(true)
})

afterEach(() => {
  delete navigator.onLine
  vi.unstubAllGlobals()
})

function sessionCacheKeys() {
  const keys = []
  for (let i = 0; i < sessionStorage.length; i++) {
    const k = sessionStorage.key(i)
    if (k.startsWith('spesa-cache-')) keys.push(k)
  }
  return keys
}

describe('signOutAndClearCaches', () => {
  it('leaves no records in the offline database, for any user', async () => {
    const ctx = await load()
    await seed(ctx)
    expect(fake.rawSnapshots().length).toBeGreaterThan(0)

    await ctx.signOut.signOutAndClearCaches()

    expect(fake.rawAll()).toEqual([])
  })

  it('clears the personal group cache, LRU caches (memory + sessionStorage) and the offline session', async () => {
    const ctx = await load()
    await seed(ctx)

    await ctx.signOut.signOutAndClearCaches()

    expect(ctx.personal.getCachedPersonalGroupId()).toBeNull()
    expect(ctx.billViewCache.get('bill-1')).toBeUndefined()
    expect(ctx.groupHistoryCache.get('g1')).toBeUndefined()
    expect(sessionCacheKeys()).toEqual([])
    expect(await ctx.db.readOfflineSession()).toBeNull()
  })

  it('wipes everything BEFORE supabase.auth.signOut is called', async () => {
    const ctx = await load()
    await seed(ctx)
    const atCall = {}
    mockSignOut.mockImplementation(async () => {
      atCall.raw = fake.rawAll().length
      atCall.personal = ctx.personal.getCachedPersonalGroupId()
      atCall.bill = ctx.billViewCache.get('bill-1')
      atCall.sessionKeys = sessionCacheKeys()
      return { error: null }
    })

    await ctx.signOut.signOutAndClearCaches()

    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(atCall.raw).toBe(0)
    expect(atCall.personal).toBeNull()
    expect(atCall.bill).toBeUndefined()
    expect(atCall.sessionKeys).toEqual([])
  })

  it('still wipes everything when supabase.auth.signOut rejects', async () => {
    const ctx = await load()
    await seed(ctx)
    mockSignOut.mockRejectedValue(new Error('boom'))

    await ctx.signOut.signOutAndClearCaches().catch(() => {})

    expect(fake.rawAll()).toEqual([])
    expect(ctx.billViewCache.get('bill-1')).toBeUndefined()
    expect(ctx.personal.getCachedPersonalGroupId()).toBeNull()
    expect(sessionCacheKeys()).toEqual([])
  })

  it('still wipes everything when supabase.auth.signOut returns { error }', async () => {
    const ctx = await load()
    await seed(ctx)
    mockSignOut.mockResolvedValue({ error: new Error('server said no') })

    await ctx.signOut.signOutAndClearCaches().catch(() => {})

    expect(fake.rawAll()).toEqual([])
    expect(ctx.billViewCache.get('bill-1')).toBeUndefined()
  })

  it('signs out with scope local when offline, and still wipes', async () => {
    setOnline(false)
    const ctx = await load()
    await seed(ctx)

    await ctx.signOut.signOutAndClearCaches()

    expect(mockSignOut).toHaveBeenCalled()
    expect(mockSignOut.mock.calls[0][0]).toEqual({ scope: 'local' })
    expect(fake.rawAll()).toEqual([])
    expect(ctx.billViewCache.get('bill-1')).toBeUndefined()
  })

  it('falls back to a local sign-out after a network error while online', async () => {
    const ctx = await load()
    await seed(ctx)
    mockSignOut.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ error: null })

    await ctx.signOut.signOutAndClearCaches().catch(() => {})

    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(fake.rawAll()).toEqual([])
  })

  it('falls back to a local sign-out when signOut returns a retryable network { error }', async () => {
    const ctx = await load()
    await seed(ctx)
    mockSignOut
      .mockResolvedValueOnce({ error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 } })
      .mockResolvedValue({ error: null })

    await ctx.signOut.signOutAndClearCaches().catch(() => {})

    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(fake.rawAll()).toEqual([])
  })

  it('after sign-out a fresh module load finds no session and no snapshots for either user', async () => {
    const ctx = await load()
    await seed(ctx)
    await ctx.signOut.signOutAndClearCaches()

    const fresh = await load()
    expect(await fresh.db.readOfflineSession()).toBeNull()
    expect(await fresh.db.readAllOfflineSnapshots(A)).toEqual([])
    expect(await fresh.db.readAllOfflineSnapshots(B)).toEqual([])
    expect(await fresh.db.getOfflineLastUpdated(A)).toBeNull()
  })

  it('does not restore the previous account on a later hydration (second account on the same device)', async () => {
    const ctx = await load()
    await seed(ctx)
    await ctx.signOut.signOutAndClearCaches()

    const fresh = await load()
    const { hydrateOfflineCachesForUser } = await import('./offlineHydration')
    const result = await hydrateOfflineCachesForUser(B)
    expect(result.count).toBe(0)
    expect(fresh.billViewCache.get('bill-2')).toBeUndefined()
  })

  it('still calls supabase.auth.signOut when indexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined)
    const ctx = await load()
    ctx.personal.setCachedPersonalGroupId('personal-A')

    await ctx.signOut.signOutAndClearCaches()

    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(ctx.personal.getCachedPersonalGroupId()).toBeNull()
  })

  it('still calls supabase.auth.signOut when indexedDB.open throws or errors', async () => {
    for (const mode of ['throw', 'error', 'blocked']) {
      mockSignOut.mockClear()
      fake.ctl.openMode = mode
      const ctx = await load()
      await ctx.signOut.signOutAndClearCaches()
      expect(mockSignOut, `openMode=${mode}`).toHaveBeenCalledTimes(1)
    }
  })
})
