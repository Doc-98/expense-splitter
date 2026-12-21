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
            let pending = 0
            let completeScheduled = false
            let done = false
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              error: null,
            }
            const finishIfIdle = () => {
              if (completeScheduled || done) return
              completeScheduled = true
              queueMicrotask(() => {
                completeScheduled = false
                if (!done && pending === 0) {
                  done = true
                  tx.oncomplete?.()
                }
              })
            }
            const runReq = (executor) => {
              pending++
              const r = { result: undefined, error: null, onsuccess: null, onerror: null }
              queueMicrotask(() => {
                try {
                  executor(r)
                } catch (err) {
                  r.error = err
                  tx.error = err
                  r.onerror?.({ target: r })
                  if (!done) {
                    done = true
                    tx.onerror?.({ target: tx })
                  }
                } finally {
                  pending--
                  finishIfIdle()
                }
              })
              return r
            }
            tx.objectStore = () => ({
              indexNames: {
                contains: (idxName) => entry.indexes.has(idxName),
              },
              put: (value) =>
                runReq((r) => {
                  entry.storeMap.set(value.id, structuredClone(value))
                  r.result = value.id
                  r.onsuccess?.({ target: r })
                }),
              delete: (id) =>
                runReq((r) => {
                  entry.storeMap.delete(id)
                  r.result = undefined
                  r.onsuccess?.({ target: r })
                }),
              clear: () =>
                runReq((r) => {
                  entry.storeMap.clear()
                  r.result = undefined
                  r.onsuccess?.({ target: r })
                }),
              get: (id) =>
                runReq((r) => {
                  const hit = entry.storeMap.get(id)
                  r.result = hit === undefined ? undefined : structuredClone(hit)
                  r.onsuccess?.({ target: r })
                }),
              getAll: () =>
                runReq((r) => {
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
                    runReq((r) => {
                      r.result = match(range)
                      r.onsuccess?.({ target: r })
                    }),
                  getAllKeys: (range) =>
                    runReq((r) => {
                      r.result = match(range).map((v) => v.id)
                      r.onsuccess?.({ target: r })
                    }),
                }
              },
            })
            finishIfIdle()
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
