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
  'Bringing in your Splitwise history is new: one receipt with everything in it, and one button to add it all',
  'It works out who\'s who, and leaves alone what is already here, so you can bring in a newer file later',
  'Where the file doesn\'t say who paid, it suggests the answer that makes the balances match',
  'You can take a whole Splitwise import back, right away or later',
  'Money you just handed over can stop counting as spending: Payments among your bills finds debts and loans written down as bills',
  'A bill called something like "Debt" asks if it was only a payment, and any payment made that way can go back to being a bill',
]
