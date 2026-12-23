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
  'Fixed: tapping "Mark paid" or adding an item twice in a row no longer saves it twice',
  'After recording a payment you now get a clear confirmation of who paid whom and how much',
  'Record a payment starts on you and the person you owe, and can fill in the amount for you',
  'Search ignores accents and word order, and shows similar names when you make a typo',
  'A new bill starts with the category you gave the last bill with the same name',
  'With multiple payers, you see how much is left, or too much, as you type, with each person on one line',
  'A deleted bill folds away at once instead of vanishing a moment later',
]
