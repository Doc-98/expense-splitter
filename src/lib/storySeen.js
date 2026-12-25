import { isMonthKey } from './monthStory'

// The last month whose story was opened on this device ("2026-11"), so the
// home page offers a new one once and then steps back.
const STORAGE_KEY = 'spesa-month-story-seen'

export function lastStorySeen() {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function clearStorySeen() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage blocked: nothing was kept.
  }
}

export function rememberStorySeen(month) {
  if (!isMonthKey(month)) return
  try {
    if ((lastStorySeen() || '') < month) localStorage.setItem(STORAGE_KEY, month)
  } catch {
    // Storage blocked: it's offered again next time, nothing worse.
  }
}
