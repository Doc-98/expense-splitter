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
  'The header now says Spesa, like the rest of the app',
  'Settings and Group Settings remember which section you were on when you refresh, and links such as "Settings → Budgets" on Your Stats now take you straight there',
  'The back arrow on Settings, the Guide, About and Scan settings takes you home when you opened the page directly from a link or a refresh',
  'On iPhone and iPad, Safari shows how to install Spesa: tap Share, then Add to Home Screen. You can dismiss the tip',
  'Links in text, such as "Settings → Budgets" or a group\'s name on Your Stats, are now Spesa green and underlined instead of the browser\'s blue',
  'The guide\'s pointers into Settings, such as "Settings → Scan", are now links that open that section',
]
