import { createKeyedQueue } from './keyedQueue'

// Changes shown at once and saved one after another, per key (an item, or the
// bill): quick ones reach the server in the order they were made. When one
// fails, its fields go back to what was last saved, unless a newer change to
// them is still on its way.
//
// write(key, { before, patch, show, send }):
//   before  the thing as it's shown now
//   patch   the fields that change
//   show    puts fields on the page
//   send    saves the patch, and throws if it can't
// Resolves to { idle, error }, like keyedQueue.js.
export function createOptimisticWrites() {
  const enqueue = createKeyedQueue()
  const pending = new Map() // key -> { saved: fields, waiting: { field: count } }

  return async function write(key, { before, patch, show, send }) {
    if (!pending.has(key)) pending.set(key, { saved: {}, waiting: {} })
    const { saved, waiting } = pending.get(key)
    const fields = Object.keys(patch)
    for (const field of fields) {
      if (!waiting[field]) saved[field] = before[field] ?? null
      waiting[field] = (waiting[field] || 0) + 1
    }
    show(patch)
    const { idle, error } = await enqueue(key, send)
    for (const field of fields) {
      waiting[field]--
      if (!error) saved[field] = patch[field]
    }
    if (error) {
      const back = fields.filter((field) => !waiting[field]).map((field) => [field, saved[field]])
      if (back.length) show(Object.fromEntries(back))
    }
    if (idle) pending.delete(key)
    return { idle, error }
  }
}
