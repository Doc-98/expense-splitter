import { categoryColor } from '../lib/categoryPalette'

// A category with its budget to fill in, and how much of it is gone. `spent`
// is null when that isn't known.
export default function BudgetLine({ category, value, amount, spent, symbol, format, label, saved, disabled, onChange, onSave }) {
  const has = amount > 0
  const over = has && spent !== null && spent > amount
  return (
    <li>
      <label className="set-line">
        <span className="category-dot" style={{ background: categoryColor(category.color) }} />
        <span className="set-words">
          <span>{category.name}</span>
          {has && spent !== null && (
            <span className="set-spent">
              <span className="set-spent-bar" aria-hidden="true">
                <span
                  style={{
                    width: `${Math.min(100, Math.max(0, (spent / amount) * 100))}%`,
                    background: over ? 'var(--negative)' : categoryColor(category.color),
                  }}
                />
              </span>
              <span className={`set-sub ${over ? 'is-over' : ''}`}>
                {format(spent)} {over ? 'spent, over' : 'so far'}
              </span>
            </span>
          )}
        </span>
        {onChange ? (
          <span className={`set-money mono ${saved ? 'is-saved' : ''}`}>
            {symbol}
            <input
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onBlur={onSave}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              placeholder="None"
              inputMode="decimal"
              aria-label={label}
              disabled={disabled}
            />
          </span>
        ) : (
          <span className="mono">{format(amount)}</span>
        )}
      </label>
    </li>
  )
}
