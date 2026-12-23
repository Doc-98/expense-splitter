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
  'More consistent buttons, labels, wording, and 44px touch targets across Settings, Group Settings, bills, settle-up, stats, graphs, imports, and guide screens',
  'Clearer offline, loading, empty, and error states (disabled Group Data rows offline, uniform offline icons, empty-group stats state, hidden "You lent €0.00" on even bills, and "Done" on auto-saved pages)',
  'Fixed negative balance sign placement (−€12.34 instead of €-12.34), added Uncategorized to Your Graphs filter, and aligned rounding and date formatting across the app',
  'Fixed offline bill/payment rows so the swipe Delete strip stays hidden at rest, styled the draft note field, aligned switches and banner icons, and preserved open drafts when resizing across the desktop split breakpoint',
]
