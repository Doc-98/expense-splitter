// How a group, or a page inside it, opens (Settings > Secret): what you
// tapped comes along to its place on the page, the page comes up like a
// sheet, or it comes in from the side. A per-device display preference like
// the opening animation: localStorage only, never the account.
const STORAGE_KEY = 'spesa-page-opening'

export const PAGE_OPENINGS = ['along', 'sheet', 'side']
const DEFAULT_OPENING = 'along'

// The one picked, when the device wouldn't keep it: until a refresh.
let unsaved = null

export function getPageOpening() {
  if (unsaved) return unsaved
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return PAGE_OPENINGS.includes(stored) ? stored : DEFAULT_OPENING
  } catch {
    return DEFAULT_OPENING
  }
}

export function setPageOpening(opening) {
  const next = PAGE_OPENINGS.includes(opening) ? opening : DEFAULT_OPENING
  try {
    localStorage.setItem(STORAGE_KEY, next)
    unsaved = null
  } catch {
    unsaved = next
  }
  return next
}
