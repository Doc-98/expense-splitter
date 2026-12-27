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
  'Your Stats and Group stats have a new look: a ring of where the money went, drawn as the page opens, and everything else in tabs under it',
  'Swipe the ring to turn it into columns by day or month, then into a running total beside the period before. They replace the separate graphs page',
  'Tap categories in the ring or the list to add them up. Tap a day in the columns or the running total to see what it was made of',
  'Tap the period at the top of the stats to go straight to any week, month or year',
  'Your budgets have their own tab in the stats. Settings → Layout now has a switch to show or hide them',
  "On a phone, tap a bill and its row grows into the bill's page. Going back shrinks it into its row, with the list where you left it",
  'A bill opened for the first time shows its name, date and total at once',
  'Opening a second group no longer blanks the page behind it',
]
