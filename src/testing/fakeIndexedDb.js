// Minimal spec-faithful in-memory IndexedDB mock for Vitest / jsdom tests.
export function createFakeIndexedDb({ openMode = 'ok' } = {}) {
  const databases = new Map()
  const versions = new Map()
  const ctl = { openMode }

  function makeReq(executor) {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null }
    queueMicrotask(() => {
      try {
        executor(req)
      } catch (err) {
        req.error = err
        req.onerror?.({ target: req })
      }
    })
    return req
  }

  function rawRecords(dbName = 'spesa-offline', storeName = 'snapshots') {
    const store = databases.get(dbName)?.get(storeName)
    if (!store) return []
    return Array.from(store.storeMap.entries()).map(([key, value]) => ({ key, value }))
  }

  return {
    _ctl: ctl,
    _databases: databases,
    _rawRecords: rawRecords,
    open(name, version = 1) {
      if (ctl.openMode === 'throw') {
        throw new DOMException('indexedDB.open is not allowed', 'SecurityError')
      }
      return makeReq((req) => {
        if (ctl.openMode === 'error') {
          req.error = new DOMException('open failed', 'UnknownError')
          req.onerror?.({ target: req })
          return
        }
        if (ctl.openMode === 'blocked') {
          req.onblocked?.({ target: req })
          return
        }
        let stores = databases.get(name)
        const prevVersion = versions.get(name) || 0
        const isNew = !stores
        if (isNew) {
          stores = new Map()
          databases.set(name, stores)
        }
        const needsUpgrade = isNew || version > prevVersion
        if (needsUpgrade) versions.set(name, version)
        const db = {
          objectStoreNames: {
            contains: (storeName) => stores.has(storeName),
          },
          createObjectStore: (storeName) => {
            const storeMap = new Map()
            const indexes = new Map()
            stores.set(storeName, { storeMap, indexes })
            return {
              createIndex: (idxName, keyPath) => {
                indexes.set(idxName, keyPath)
              },
            }
          },
          close: () => {},
          transaction: (storeName) => {
            const entry = stores.get(storeName)
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: () => ({
                indexNames: {
                  contains: (idxName) => entry.indexes.has(idxName),
                },
                put: (value) => {
                  entry.storeMap.set(value.id, structuredClone(value))
                  queueMicrotask(() => tx.oncomplete?.())
                },
                delete: (id) => {
                  entry.storeMap.delete(id)
                  queueMicrotask(() => tx.oncomplete?.())
                },
                clear: () => {
                  entry.storeMap.clear()
                  queueMicrotask(() => tx.oncomplete?.())
                },
                get: (id) =>
                  makeReq((r) => {
                    const hit = entry.storeMap.get(id)
                    r.result = hit === undefined ? undefined : structuredClone(hit)
                    r.onsuccess?.({ target: r })
                  }),
                getAll: () =>
                  makeReq((r) => {
                    r.result = Array.from(entry.storeMap.values()).map((v) => structuredClone(v))
                    r.onsuccess?.({ target: r })
                  }),
                index: (idxName) => {
                  const field = entry.indexes.get(idxName)
                  const match = (range) => {
                    const target = range && typeof range === 'object' && 'lower' in range ? range.lower : range
                    return Array.from(entry.storeMap.values())
                      .filter((v) => v[field] === target)
                      .map((v) => structuredClone(v))
                  }
                  return {
                    getAll: (range) =>
                      makeReq((r) => {
                        r.result = match(range)
                        r.onsuccess?.({ target: r })
                      }),
                    getAllKeys: (range) =>
                      makeReq((r) => {
                        r.result = match(range).map((v) => v.id)
                        r.onsuccess?.({ target: r })
                      }),
                  }
                },
              }),
            }
            queueMicrotask(() => tx.oncomplete?.())
            return tx
          },
        }
        req.result = db
        if (needsUpgrade) req.onupgradeneeded?.({ target: req })
        req.onsuccess?.({ target: req })
      })
    },
  }
}
