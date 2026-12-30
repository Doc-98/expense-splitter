// A way something looks, picked on this device: localStorage only, never the
// account. The first of `looks` is the default.
export function savedLook(key, looks) {
  // The one picked, when the device wouldn't keep it: until a refresh.
  let unsaved = null
  const known = (look) => (looks.includes(look) ? look : looks[0])
  return {
    get() {
      if (unsaved) return unsaved
      try {
        return known(localStorage.getItem(key))
      } catch {
        return looks[0]
      }
    },
    set(look) {
      const next = known(look)
      try {
        localStorage.setItem(key, next)
        unsaved = null
      } catch {
        unsaved = next
      }
      return next
    },
  }
}
