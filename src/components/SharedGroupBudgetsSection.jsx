import { useCallback, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { groupStatsForRange } from '../lib/statsPayload'
import { groupBudgetRows, groupBudgetTrackRecord } from '../lib/groupBudgets'
import { budgetComparisonRange } from '../lib/budgetPeriod'
import { BUDGET_HISTORY_MAX_STEPS, BUDGET_TRACK_RECORD_PERIODS, describeTrackRecord } from '../lib/budgets'
import BudgetBars from './BudgetBars'
import PeriodStepper from './PeriodStepper'

// Shared "Group budgets", in the Budgets tab of GroupStats.jsx:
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
  // Which week or month: 0 is the current one. The page keeps it, so that
  // it's still there after a look at another tab.
  offset: budgetOffset,
  onOffset,
}) {
  const budgetRange = useMemo(() => budgetComparisonRange(budgetPeriod, budgetOffset), [budgetPeriod, budgetOffset])

  const spendForRange = useCallback(
    (range) => groupStatsForRange(payload, range).categories,
    [payload]
  )

  const rows = useMemo(
    () => groupBudgetRows(budgets, categories, spendForRange(budgetRange), budgetPeriod),
    [budgets, categories, spendForRange, budgetRange, budgetPeriod]
  )

  const records = useMemo(
    () =>
      Object.fromEntries(
        groupBudgetTrackRecord(budgets, categories, spendForRange, budgetPeriod, BUDGET_TRACK_RECORD_PERIODS).map((row) => [
          row.key,
          { over: row.overCount > 0, text: describeTrackRecord(row.overCount, budgetPeriod, row.periods) },
        ])
      ),
    [budgets, categories, spendForRange, budgetPeriod]
  )

  if (rows.length === 0) return null

  const maxBack = BUDGET_HISTORY_MAX_STEPS[budgetPeriod] || 12
  const budgetUnit = budgetPeriod === 'week' ? 'week' : 'month'

  return (
    <section>
      <h2 className="stats-panel-title">Group budgets</h2>
      <PeriodStepper
        unit={budgetUnit}
        canGoBack={budgetOffset > -maxBack}
        canGoOn={budgetOffset < 0}
        onStep={(step) => onOffset(budgetOffset + step)}
      >
        <span className="period-step-name" aria-live="polite">
          {budgetRange.label}
        </span>
      </PeriodStepper>
      <BudgetBars rows={rows} records={records} />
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
