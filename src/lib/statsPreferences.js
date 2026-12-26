// Deliberately plain localStorage, not synced via Supabase — same
// reasoning as scan settings and the currency/theme choices already in
// this app: this is a per-device "how I like to look at my own stats"
// preference, not data that needs to follow you to another device.
const STORAGE_KEY = 'spesa-stats-preferences'

const DEFAULTS = {
  // Which kind of period a stats page opens on — Your Stats and
  // every group's Stats page share this one preference, so it behaves the
  // same everywhere rather than needing to be set separately per page.
  // Always applied with offset 0 (the current week/month/year) —
  // "default" means a granularity, never a specific frozen point in time.
  defaultGranularity: 'month',
  // Whether your budgets get a tab on the stats pages: not when 'hidden'.
  // Anything else shows it ('top' and 'bottom' were two places on the page,
  // before the stats had tabs, and are still what's saved on some devices).
  thresholdsPosition: 'top',
  // Whether Budgets (Settings → Budgets, and the section on Your Stats) are
  // compared against the current calendar week or the current calendar
  // month — see lib/budgetPeriod.js for the full reasoning. Deliberately
  // still just a local preference like everything else here, even though
  // it governs real Supabase-backed data: spending_thresholds.amount is
  // always, unconditionally, a *monthly* figure in the database regardless
  // of this setting — 'week' only changes the unit this device divides
  // that figure into for display and editing, it never rewrites what's
  // actually stored. That's what keeps this safe to leave device-local
  // (no migration, no account-wide sync) — two devices with this set
  // differently are just viewing the same unambiguous monthly number in
  // different units, not disagreeing about what it means.
  budgetPeriod: 'month',
}

export function getStatsPreferences() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS }
  } catch {
    return { ...DEFAULTS }
  }
}

export function setStatsPreferences(partial) {
  const next = { ...getStatsPreferences(), ...partial }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Storage full or blocked: the change still applies to this visit.
  }
  return next
}
