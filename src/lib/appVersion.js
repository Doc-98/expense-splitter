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
  'Bank statements with dates written day-first (05/03/2026, 05.03.2026) import on the right day, and a date that does not exist is skipped with a warning instead of moving to another month',
  'A new bill opens straight away without reloading the app, and pressing Enter twice no longer creates it twice',
  "Switching groups no longer briefly shows the previous group's bills or balance",
  "The personal space's Share recap counts a bill's category for items that don't have one of their own",
  'Subscriptions are only split between members still in the group, skip an occurrence when nobody is left to share it, and pause themselves when the person paying has left — pick a new payer and resume to catch up',
  'Signing out clears everything the app had kept from your account on that device',
  'A request that failed because your login had just expired now retries with the refreshed login instead of showing an error',
]
