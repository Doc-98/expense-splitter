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
  'The app opens faster: there is far less to download before the first screen, and pages you open less often load the first time you need them',
  'Settle up now includes a debt of exactly one cent instead of dropping it',
  "If a bill hits an error, only that bill shows it: the bill list beside it keeps working, and opening another bill clears it",
  'Categorizing bills with AI now tells you when your API key, the model name or the rate limit is the problem, instead of quietly suggesting nothing',
  'An AI request that takes too long now stops with a message instead of leaving you waiting',
  'Scanning a long receipt with Claude no longer gets cut off partway, and AI answers with extra text around them are read correctly',
]
