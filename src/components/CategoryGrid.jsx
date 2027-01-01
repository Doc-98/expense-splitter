import { categoryColor } from '../lib/categoryPalette'

// A group's categories to tap one of: two in a row, three when there are many.
// `value` is the one it's in, `hint` the one guessed at (ids), `hopping` those
// something has just gone into.
export default function CategoryGrid({ label, categories, value, hint, hopping = [], disabled = false, className = '', onPick }) {
  return (
    <div className={`category-grid ${categories.length > 8 ? 'is-many' : ''} ${className}`} role="group" aria-label={label}>
      {categories.map(({ id, name, color }) => (
        <button
          key={id}
          type="button"
          data-category={id}
          className={`${hint === id ? 'is-hint' : ''} ${hopping.includes(id) ? 'is-hopping' : ''}`}
          aria-label={hint === id ? `${name}, AI's guess` : undefined}
          aria-pressed={id === value}
          disabled={disabled}
          onClick={() => onPick(id)}
        >
          <span className="category-dot" style={{ background: categoryColor(color) }} aria-hidden="true" />
          <span>{name}</span>
        </button>
      ))}
    </div>
  )
}
