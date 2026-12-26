import { comparisonTone, shownPercent } from '../lib/periodComparison'

// How much a figure changed since the period before, kept short: "▲ 17%".
// `before` names that period ("November") for a screen reader; on screen
// it's said once, above or beside the badges. Shared by both stats pages.
// `comparison` comes from comparePeriods(), and is null for all time.
export default function ComparisonBadge({ comparison, before }) {
  if (!comparison || (comparison.previous === 0 && comparison.current === 0)) return null
  const { changePercent } = comparison
  return (
    <span className={`comparison-badge ${comparisonTone(comparison)}`}>
      {changePercent === null ? (
        <>
          new<span className="visually-hidden">, nothing in {before}</span>
        </>
      ) : changePercent === 0 ? (
        <>
          same<span className="visually-hidden"> as {before}</span>
        </>
      ) : (
        <>
          <span aria-hidden="true">{changePercent > 0 ? '▲' : '▼'} </span>
          {shownPercent(changePercent)}<span className="visually-hidden"> {changePercent > 0 ? 'more' : 'less'} than {before}</span>
        </>
      )}
    </span>
  )
}
