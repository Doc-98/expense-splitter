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
  'The settings pages are new, yours and every group’s. They come in three looks: choose under Settings, Layout, Settings pages',
  'Changing how the app looks shows you the result at once, in a picture at the top of Layout',
  'A group’s members, guests and invite link are now on one page, People: tap a face to see what you can do with it',
  'Leaving a group, deleting it or deleting all its bills is now a press and hold, with nothing to type',
  'Recording a payment has a new look: the two of you face to face, an arrow to swap who paid, and what’s left to settle after it',
  '“All of it” fills in the whole amount owed, and whoever might be paying you back is one tap away',
  'History is grouped by month, with what you’ve received and paid: tap a face to see only the payments with that person',
  'To undo a payment, tap it in History, then Undo. It also says who recorded it, and when',
]
