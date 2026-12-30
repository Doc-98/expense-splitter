// Lets a load wait for the saves already on their way, so that it never comes
// back with what was there before them.
export function createSaveQueue() {
  let pending = Promise.resolve()
  return {
    run(save) {
      const saved = save()
      pending = Promise.allSettled([pending, saved])
      return saved
    },
    settled: () => pending,
  }
}
