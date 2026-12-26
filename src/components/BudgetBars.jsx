import { useCurrency } from '../context/CurrencyContext'

// Budgets on the stats pages: each row is a category, what's been spent of
// its budget, a bar, and what's left. Over budget turns the bar and the
// amounts the "money out" red, and says so. `rows` come from budgetRows()
// (lib/budgets.js) with a `color` added. `records`, by the same key, is how
// the months or weeks before went ({ over, text }). `hereByKey`, on a
// group's page, is how much of each was spent in that group, said when
// that's not all of it.
export default function BudgetBars({ rows, records, hereByKey, format: formatProp }) {
  const { format: contextFormat } = useCurrency()
  const format = formatProp || contextFormat
  return (
    <ul className="stats-card">
      {rows.map((t, i) => {
        const here = hereByKey?.[t.key] ?? 0
        const record = records?.[t.key]
        return (
          <li key={t.key} className="stats-row budget-row" style={{ '--rise-order': Math.min(i, 9) }}>
            <span className="budget-row-line">
              <span className="category-dot" style={{ background: t.color }} />
              <span className="stats-row-name">{t.name}</span>
              <span className={`mono budget-row-amounts ${t.over ? 'balance-negative' : ''}`}>
                <span className="stats-bar-amount">{format(t.spent)}</span> of{' '}
                <span className="stats-bar-amount">{format(t.amount)}</span>
              </span>
            </span>
            <span className="stats-bar-track">
              <span
                className={`stats-bar-fill ${t.over ? 'over-budget' : ''}`}
                style={{
                  width: `${Math.max(0, Math.min(100, (t.spent / t.amount) * 100))}%`,
                  background: t.over ? undefined : t.color,
                }}
              />
            </span>
            <span className="budget-row-line stats-row-note">
              <span className="budget-row-record">
                {record && <span className={record.over ? 'balance-negative' : ''}>{record.text}</span>}
                {hereByKey && here !== t.spent && <span>{format(here)} in this group</span>}
              </span>
              <span className={t.over ? 'balance-negative' : ''}>
                <span className="mono">{format(Math.abs(t.amount - t.spent))}</span> {t.over ? 'over' : 'left'}
              </span>
            </span>
          </li>
        )
      })}
    </ul>
  )
}
