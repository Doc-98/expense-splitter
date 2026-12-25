import { useCurrency } from '../context/CurrencyContext'
import RollingAmount from './RollingAmount'

// The items a scan has found while it's still reading, printed onto the
// receipt one after another under the scanner's light, with the total
// rolling up as they come. Only to look at: once it's done, the real ones
// take their place. `label`: which receipt, when
// there are several.
export default function FoundSoFar({ items, label }) {
  const { format } = useCurrency()
  const total = items.reduce((sum, item) => sum + (Number(item.total_price) || 0), 0)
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
      <div className="receipt-total-row">
        <span>Total so far</span>
        <RollingAmount className="mono" text={format(total)} />
      </div>
      <span className="scan-beam" aria-hidden="true" />
    </section>
  )
}
