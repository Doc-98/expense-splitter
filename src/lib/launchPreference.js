// Which animation plays when Spesa opens (Settings > Secret). A per-device
// display preference like the theme: localStorage only, never the account.
const STORAGE_KEY = 'spesa-launch-look'

export const LAUNCH_LOOKS = ['split', 'name']
const DEFAULT_LOOK = 'split'

// Read before anything renders, so blocked storage must not throw.
export function getLaunchLook() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return LAUNCH_LOOKS.includes(stored) ? stored : DEFAULT_LOOK
  } catch {
    return DEFAULT_LOOK
  }
}

export function setLaunchLook(look) {
  const next = LAUNCH_LOOKS.includes(look) ? look : DEFAULT_LOOK
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {
    // Not remembered for next time.
  }
  return next
}
