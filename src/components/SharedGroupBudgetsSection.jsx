import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { groupStatsForRange } from '../lib/statsPayload'
import { groupBudgetRows, groupBudgetTrackRecord } from '../lib/groupBudgets'
import { budgetComparisonRange } from '../lib/budgetPeriod'
import { BUDGET_HISTORY_MAX_STEPS, BUDGET_TRACK_RECORD_PERIODS, describeTrackRecord } from '../lib/budgets'
import BudgetBars from './BudgetBars'

// Shared "Group budgets" section on GroupStats.jsx:
// Shown to every active member (admin and non-admin) whenever the group admin
// has enabled shared group budgets and set at least one category limit.
// Measures the group's total spending per category from the get_group_stats
// payload already loaded by GroupStats — never individual member shares.
export default function SharedGroupBudgetsSection({
  groupId,
  payload,
  categories,
  budgets,
  budgetPeriod,
  isAdmin,
}) {
  const [budgetOffset, setBudgetOffset] = useState(0)
  const budgetRange = useMemo(() => budgetComparisonRange(budgetPeriod, budgetOffset), [budgetPeriod, budgetOffset])

  const spendForRange = useCallback(
    (range) => groupStatsForRange(payload, range).categories,
    [payload]
  )

  const rows = useMemo(
    () => groupBudgetRows(budgets, categories, spendForRange(budgetRange), budgetPeriod),
    [budgets, categories, spendForRange, budgetRange, budgetPeriod]
  )

  const trackRecord = useMemo(
    () => groupBudgetTrackRecord(budgets, categories, spendForRange, budgetPeriod, BUDGET_TRACK_RECORD_PERIODS),
    [budgets, categories, spendForRange, budgetPeriod]
  )

  if (rows.length === 0) return null

  const maxBack = BUDGET_HISTORY_MAX_STEPS[budgetPeriod] || 12
  const budgetUnit = budgetPeriod === 'week' ? 'week' : 'month'

  return (
    <section className="stats-section">
      <h2 className="settings-section-title">Group budgets</h2>
      <div className="time-range-nav">
        <button
          type="button"
          className="btn-icon"
          onClick={() => setBudgetOffset((o) => Math.max(-maxBack, o - 1))}
          disabled={budgetOffset <= -maxBack}
          aria-label={`Previous ${budgetUnit}`}
          title={`Previous ${budgetUnit}`}
        >
          ‹
        </button>
        <span className="time-range-label-stack">
          {budgetRange.yearLabel && <span className="time-range-year mono">{budgetRange.yearLabel}</span>}
          <span className="time-range-label">{budgetRange.label}</span>
        </span>
        <button
          type="button"
          className="btn-icon"
          onClick={() => setBudgetOffset((o) => Math.min(0, o + 1))}
          disabled={budgetOffset >= 0}
          aria-label={`Next ${budgetUnit}`}
          title={`Next ${budgetUnit}`}
        >
          ›
        </button>
      </div>

      <BudgetBars rows={rows} />

      <table className="stats-table budget-track-record">
        <thead>
          <tr>
            <th>Category</th>
            <th>Last {BUDGET_TRACK_RECORD_PERIODS} {budgetUnit}s</th>
          </tr>
        </thead>
        <tbody>
          {trackRecord.map((row) => (
            <tr key={row.key}>
              <td>
                <span className="category-label">
                  <span className="category-dot" style={{ background: row.color }} />
                  {row.name}
                </span>
              </td>
              <td className={row.overCount > 0 ? 'balance-negative' : 'muted'}>
                {describeTrackRecord(row.overCount, budgetPeriod, row.periods)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className="muted stats-note">
        Total group spending (all members combined) for {budgetRange.label}.
        {isAdmin && (
          <>
            {' '}
            Edit in <Link to={`/groups/${groupId}/settings?section=budgets`}>Group settings → Budgets</Link>.
          </>
        )}
      </p>
    </section>
  )
}
