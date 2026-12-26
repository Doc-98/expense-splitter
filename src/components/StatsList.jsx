import ComparisonBadge from './ComparisonBadge'

// Its place in the wave of rows rising as the page opens.
const place = (i) => ({ '--rise-order': Math.min(i, 9) })

// What a stats tab lists: rows in one card, with a word above the amounts
// saying what they are. Each row is { key, name, note, amount } (already
// written out; `name` and `note` may hold links and buttons).
export function StatsList({ caption, rows, children }) {
  return (
    <>
      {caption && <p className="stats-caption">{caption}</p>}
      <ul className="stats-card">
        {rows.map((row, i) => (
          <li key={row.key} className="stats-row" style={place(i)}>
            <span className="stats-row-main">
              <span className="stats-row-name">{row.name}</span>
              {row.note && <span className="stats-row-note">{row.note}</span>}
            </span>
            <span className="stats-row-amount mono">{row.amount}</span>
          </li>
        ))}
        {children}
      </ul>
    </>
  )
}

// The categories, biggest first. Choosing one puts it in the ring.
export function CategoryList({ rows, before, selected, onSelect, format, children }) {
  return (
    <>
      {before && rows.length > 0 && <p className="stats-caption">compared with {before}</p>}
      <ul className="stats-card">
        {rows.map((row, i) => (
          <li key={row.key} style={place(i)}>
            <button
              type="button"
              className={`stats-row ${row.key === selected ? 'is-selected' : ''}`}
              aria-pressed={row.key === selected}
              onClick={() => onSelect(row.key === selected ? null : row.key)}
            >
              <span className="category-dot" style={{ background: row.color }} />
              <span className="stats-row-main">
                <span className="stats-row-name">{row.name}</span>
              </span>
              <ComparisonBadge comparison={row.comparison} before={before} />
              <span className="stats-row-amount mono">{format(row.amount)}</span>
            </button>
          </li>
        ))}
        {children}
      </ul>
    </>
  )
}

// Month by month, for a year or all time. `rows` are { key, label, amount }.
export function MonthBars({ caption, rows, format }) {
  const most = Math.max(1, ...rows.map((r) => r.amount))
  return (
    <>
      <p className="stats-caption">{caption}</p>
      <div className="stats-card is-padded">
        <div className="stats-bars">
          {rows.map((r) => (
            <div key={r.key} className="stats-bar-row">
              <span className="stats-bar-label">{r.label}</span>
              <div className="stats-bar-track">
                <div className="stats-bar-fill" style={{ width: `${Math.max(0, (r.amount / most) * 100)}%` }} />
              </div>
              <span className="mono stats-bar-value">{format(r.amount)}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
