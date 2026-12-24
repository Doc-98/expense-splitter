// Carries things to the new bill page (pages/NewBill.jsx) that can't go in
// a URL, in memory only, so nothing about an unsaved bill is ever stored:
//   - the receipts just added with the floating camera or upload button
//   - everything filled in so far, when "Set up" leads away to Scan
//     settings, so coming back finds the page as it was
// One thing at a time, under a key the page recognises. Reading doesn't
// clear it (React may start a page twice in development); the page calls
// clearHandoff() once it's done with it.
let held = { key: null, value: null }

export function holdHandoff(key, value) {
  held = { key, value }
}

export function peekHandoff(key) {
  return key && held.key === key ? held.value : null
}

export function clearHandoff() {
  held = { key: null, value: null }
}

// A bill left unfinished without saying "Discard": the phone's Back, or
// another bill tapped in the list beside it. Kept for the next time the
// page opens at the same address by the same person, until the app closes.
let unfinished = { path: null, userId: null, value: null }

export function keepUnfinished(path, userId, value) {
  unfinished = { path, userId, value }
}

export function peekUnfinished(path, userId) {
  return unfinished.path === path && unfinished.userId === userId ? unfinished.value : null
}

export function clearUnfinished() {
  unfinished = { path: null, userId: null, value: null }
}
