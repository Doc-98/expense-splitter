// The time-period granularities TimeRangeSelector offers, and their labels.
// Lives outside the component file (React Fast Refresh needs a component
// file to export only components) and is shared with the Settings page's
// own "Default period" picker (Profile section) — same list and labels, so
// it can't drift from what the selector itself offers.
export const GRANULARITIES = ['week', 'month', 'year', 'all']

export function granularityLabel(g) {
  return g === 'all' ? 'All time' : g.charAt(0).toUpperCase() + g.slice(1)
}
