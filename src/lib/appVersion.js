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
  'Scanned items get readable names: "POMOD. CILIEG." becomes "Pomodori ciliegini". Check them one by one or all together, and put the printed text back with one tap',
  'Rename a scanned item once, and the next scan uses your name for it',
  'After Free OCR, "Make names readable" can ask your AI service for clearer names, sending only the names',
  'Scanned items get the category your group gave them before, with Free OCR too',
  'AI scans read names, cancelled lines, returns, deposits and offers more carefully',
  'Items show up on the new bill as they are found, while the receipt is still being read',
  'Stop now really stops a scan: AI services are told to stop, and Free OCR shuts down at once',
  'Receipt photos are cropped and straightened before they are read, so Free OCR finds far more on a tilted or distant photo',
  'HEIC photos from an iPhone can be scanned in any browser',
  'Large photos work with Claude too, and upload faster to every AI service',
  "After a scan, the bill tells you if the items don't add up to the total printed on the receipt",
  'Free OCR takes a discount printed alone under an item off that item, and no longer drops things like olives, baking paper or cashews',
  'Free OCR reads more kinds of receipt: quantities on their own row, prices with € or a letter attached, and totals in German, French and Spanish',
  'Gemini and Claude scans use newer models, and tell you when an answer was cut off instead of finding nothing',
]
