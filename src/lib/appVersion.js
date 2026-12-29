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
  'Adding a bill starts with one question: split the total, or split by item. You can switch at any time without losing what you entered',
  'Everyone’s face and part are right on the bill. Tap someone to leave them out or bring them back in',
  'Category, who paid, date and note are four tiles, each a tap away',
  'Several people paid? You can now say so while adding the bill, with how much each of them put in',
  'An open bill shows each person’s part and its items on a receipt. Tap a face to see their part of everything',
  'The pencil turns a bill into its own form. Tap an item to change its name, price, category or people in one place',
  'The + on the main page now makes a new group or a new bill, and grows into the page it opens',
]
