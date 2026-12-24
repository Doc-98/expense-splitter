import { useCurrency } from '../context/CurrencyContext'

// The items a scan has found while it's still reading. Only to look at: once
// it's done, the real ones take their place. `label`: which receipt, when
// there are several.
export default function FoundSoFar({ items, label }) {
  const { format } = useCurrency()
  return (
    <section className="receipt-tape found-so-far" aria-label="Found so far">
      <p className="found-so-far-head">{label ? `${label}: found so far` : 'Found so far'}</p>
      <ul>
        {items.map((item, i) => (
          <li key={i}>
            <span className="item-name">{item.name}</span>
            {item.quantity !== 1 && <span className="item-qty-badge">{item.quantity}&times;</span>}
            <span className="item-dots" aria-hidden="true" />
            <span className="item-price mono">{format(item.total_price)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
