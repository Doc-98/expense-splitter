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
  'On a phone, the + and camera buttons step aside while you scroll down, so they no longer cover the amounts',
  'Every pop-up slides away when you close it, and the highlight in a switch glides to what you choose',
  'The guide has its topics by name in a row at the top, and each one unfolds as you tap it',
  'A new sign-in page: a receipt with everyone around it, and the empty place becomes you',
  'Opening an invite link shows you taking your place, then welcomes you to the group. Wrong group? One tap takes you out',
  'A link to take over a guest\'s history shows who else is in the group before you say yes',
]
