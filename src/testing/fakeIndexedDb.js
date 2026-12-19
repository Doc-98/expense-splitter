// Minimal spec-faithful in-memory IndexedDB mock for Vitest / jsdom tests.
export function createFakeIndexedDb() {
  const databases = new Map()

  function makeReq(executor) {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null }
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

  return {
    open(name) {
      return makeReq((req) => {
        let stores = databases.get(name)
        const isNew = !stores
        if (isNew) {
          stores = new Map()
          databases.set(name, stores)
        }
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
                  entry.storeMap.set(value.id, value)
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
                    r.result = entry.storeMap.get(id)
                    r.onsuccess?.({ target: r })
                  }),
                getAll: () =>
                  makeReq((r) => {
                    r.result = Array.from(entry.storeMap.values())
                    r.onsuccess?.({ target: r })
                  }),
                index: (idxName) => {
                  const field = entry.indexes.get(idxName)
                  const match = (range) => {
                    const target = range && typeof range === 'object' && 'lower' in range ? range.lower : range
                    return Array.from(entry.storeMap.values()).filter((v) => v[field] === target)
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
        if (isNew) req.onupgradeneeded?.({ target: req })
        req.onsuccess?.({ target: req })
      })
    },
  }
}
