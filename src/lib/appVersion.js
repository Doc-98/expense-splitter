// "1.<PR number>" rather than semver, since PRs merge in order on this
// branch and are already a visible, monotonic counter of what's shipped
// (cross-referenceable against GitHub directly). Computed automatically at
// build time (see vite.config.js) from the latest squash-merge commit's
// message — every PR here is squash-merged, and GitHub always appends
// " (#123)" to that commit's own subject, so there's nothing left to bump
// by hand or for it to drift out of sync with. Read by AppHeader.jsx's
// brand chip and by the Settings > What's new section — one source of truth
// for both.
export const APP_VERSION = import.meta.env.VITE_APP_VERSION

// A short, synthetic recap of what changed in the current APP_VERSION —
// not a full changelog (that's what git history/GitHub is for), just
// enough for "what's new" on the Updates section. Unlike APP_VERSION
// itself, this stays editorial and hand-maintained (there's no reliable
// way to summarize "what a human would care about" from a commit message
// alone) — replace this list with each PR that ships something visible.
export const WHATS_NEW = [
  'Sorting older bills into categories is a new page: one receipt per name, one tap to stamp it, and you check everything before it\'s saved',
  'When some bills of a name belong elsewhere, tick them and tear them off: a long list unrolls, and whole months can be ticked at once',
  'Categories come along from Splitwise: each one goes to yours, and you can check and change them before anything is added',
  'A group you left stays in your stats even when all you had there was a refund',
  'Going from one group\'s stats to another\'s no longer shows the first one\'s figures for a moment',
]
