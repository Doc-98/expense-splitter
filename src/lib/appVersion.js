// "1.<PR number>" rather than semver, since PRs merge in order on this
// branch and are already a visible, monotonic counter of what's shipped
// (cross-referenceable against GitHub directly). Computed automatically at
// build time (see vite.config.js) from the latest squash-merge commit's
// message — every PR here is squash-merged, and GitHub always appends
// " (#123)" to that commit's own subject, so there's nothing left to bump
// by hand or for it to drift out of sync with. Read by AppHeader.jsx's
// brand chip and by the Settings > Updates section — one source of truth
// for both.
export const APP_VERSION = import.meta.env.VITE_APP_VERSION

// A short, synthetic recap of what changed in the current APP_VERSION —
// not a full changelog (that's what git history/GitHub is for), just
// enough for "what's new" on the Updates section. Unlike APP_VERSION
// itself, this stays editorial and hand-maintained (there's no reliable
// way to summarize "what a human would care about" from a commit message
// alone) — replace this list with each PR that ships something visible.
export const WHATS_NEW = [
  'The groups page opens with your overall balance, and every group shows where you stand and who is in it',
  'Tap a group and its card grows into the page',
  'Saving a bill shows it landing in the list, while your balance rolls to its new value',
  'Settle up has a seesaw that levels out as people pay, and a stamp on every debt paid',
  'New: Your month, a month told in a few pages you tap through. Open it from Your Stats',
  'The running total of a scan rolls up as items are found',
  "Bills show their category's colour and name in the list",
  'Spending graphs no longer dip below zero before a rise',
  'Your Stats says "you owe" or "you\'re owed" instead of a plus or minus sign',
  "All of it stays still if your device is set to reduce motion",
]
