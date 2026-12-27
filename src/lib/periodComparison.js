// A percentage change from a previous total of (essentially) zero isn't
// meaningful — there's no useful way to express "infinite percent
// increase" — so changePercent is null in that case, and callers should
// show something else (the raw amount, or "new") instead of a percentage.
export function comparePeriods(current, previous) {
  const changeAmount = Math.round((current - previous) * 100) / 100
  const changePercent = previous > 0.005 ? Math.round((changeAmount / previous) * 1000) / 10 : null
  return { current, previous, changeAmount, changePercent }
}

// Spending more is the one to notice (red), less the good news (green):
// the other way round from a balance, where more is money coming in.
export function comparisonTone({ changePercent }) {
  return !changePercent ? 'muted' : changePercent > 0 ? 'balance-negative' : 'balance-positive'
}

// Whole percents, except where that would read as no change at all.
export const shownPercent = (changePercent) => {
  const size = Math.abs(changePercent)
  return `${size < 1 ? size : Math.round(size)}%`
}

// There's nothing to say when both were zero, nor after a period that came
// out below zero (more refunded than spent): it wasn't "nothing" either.
export const hasComparison = ({ current, previous }) => previous >= 0 && (previous !== 0 || current !== 0)

// The same change as a short sentence: "3% more than November".
export function describeComparison(comparison, before) {
  if (!hasComparison(comparison)) return ''
  const { changePercent } = comparison
  if (changePercent === null) return `Nothing in ${before}`
  if (changePercent === 0) return `Same as ${before}`
  return `${shownPercent(changePercent)} ${changePercent > 0 ? 'more' : 'less'} than ${before}`
}
