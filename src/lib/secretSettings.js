// The hidden Settings section: seven quick taps on the app's name in About show
// it under Help and updates, on this device, until it's hidden again from
// inside.
const STORAGE_KEY = 'spesa-secret-settings'

export const SECRET_TAPS = 7
// The longest pause between two taps that still counts as one run.
export const SECRET_TAP_GAP_MS = 1000

export function isSecretUnlocked() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on'
  } catch {
    return false
  }
}

export function setSecretUnlocked(on) {
  try {
    if (on) localStorage.setItem(STORAGE_KEY, 'on')
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Not remembered for next time.
  }
}

// Returns a function to call on every tap: true on the tap that completes
// the run. `hit` is false for a tap on anything else, which starts over.
export function createTapRun(taps = SECRET_TAPS, gapMs = SECRET_TAP_GAP_MS, now = () => Date.now()) {
  let count = 0
  let last = 0
  return function tap(hit) {
    const time = now()
    if (!hit) {
      count = 0
      return false
    }
    count = count > 0 && time - last <= gapMs ? count + 1 : 1
    last = time
    if (count < taps) return false
    count = 0
    return true
  }
}
