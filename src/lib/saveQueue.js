// Saves go one at a time, in the order they were asked for: two at once could
// arrive the other way round and leave the older one. A load can wait for them
// (`settled`), so that it never comes back with what was there before.
export function createSaveQueue() {
  let pending = null
  return {
    run(save) {
      const saved = pending ? pending.then(save) : save()
      const done = Promise.allSettled([saved]).then(() => {
        if (pending === done) pending = null
      })
      pending = done
      return saved
    },
    settled: async () => {
      while (pending) await pending
    },
  }
}
