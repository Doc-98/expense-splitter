import { formatMoney } from '../lib/currency'
import BudgetBars from './BudgetBars'

// "Your budgets" in the Budgets tab of a group's stats: your personal
// budgets for the categories this group has. What it shows comes from
// useGroupBudgets(), which the page calls itself, to know whether there's a
// tab to offer at all.
export default function GroupBudgetsSection({ budgets, error, budgetPeriod }) {
  // A failed refresh keeps whatever budgets are already on screen.
  if (!budgets) return error ? <p className="status-error">Couldn&rsquo;t load your budgets: {error}</p> : null

  return (
    <section>
      <h2 className="stats-panel-title">Your budgets</h2>
      <BudgetBars
        rows={budgets.rows}
        hereByKey={budgets.hereByKey}
        format={(amount) => formatMoney(amount, budgets.groupCurrency)}
      />
      <p className="muted stats-note">
        Your own share {budgetPeriod === 'week' ? 'this week' : 'this month'}, across all your groups
        {budgets.isMultiCurrency ? ` in ${budgets.groupCurrency}` : ''}.
      </p>
    </section>
  )
}
