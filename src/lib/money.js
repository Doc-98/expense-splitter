// The one rounding rule for money that is computed as a proportional share
// (price × shares / Σ shares) and then shown or stored to the cent: round to
// the nearest cent, an exact half cent going *away from zero* — the rule
// Postgres' round(numeric, 2) applies, so the stats RPCs (SQL, exact
// numerics) and this JS code (floats) give the same cent on the same data.
//
// Math.round(x * 100) / 100 is not that rule: it rounds exact halves toward
// +Infinity (-0.005 → 0, not -0.01), and float noise can push an exact half
// just below it (1.005 * 100 = 100.49999999999999, so 2.01 / 2 → 1.00).
// A shared price × share ratio is a multiple of 1/(Σ shares) cents, so a
// value that is not an exact half cent is always at least a few millionths of
// a cent away from one; the 1e-6 slack only absorbs float noise, never a
// real sub-half-cent value.
const HALF_CENT_SLACK = 1e-6

// Integer cents (a non-finite input counts as 0; never returns -0).
export function roundCents(amount) {
  const n = Number(amount)
  if (!Number.isFinite(n)) return 0
  const cents = Math.round(Math.abs(n) * 100 + HALF_CENT_SLACK)
  return n < 0 && cents !== 0 ? -cents : cents
}

// The same, as euros (a float with at most two decimals).
export function round2(amount) {
  return roundCents(amount) / 100
}
