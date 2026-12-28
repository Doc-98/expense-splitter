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
  'What you tap now comes along: open a group and its name and balance travel to their place on the page, and the same goes for Settle up, Record payment, History, stats and settings. Going back does the same in reverse, with the phone’s back gesture too',
  'The back arrow really goes back now: swiping back after it no longer reopens the page you just left',
  'Recording a payment now gets the same green finish as saving a bill',
  'On a computer, bills open out of their row too, beside the list',
  'The amount in the middle of the stats ring is a little smaller, so long amounts have more room',
]
