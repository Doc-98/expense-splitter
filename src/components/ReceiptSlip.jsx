import { useCurrency } from '../context/CurrencyContext'
import RollingAmount from './RollingAmount'
import { SuggestedIcon } from './icons'

// A bill's items on a receipt coming out of a printer: the dark bar it comes
// from, and the paper with its torn edge.
export default function ReceiptSlip({ children, className = '' }) {
  return (
    <div className={`slip ${className}`}>
      <div className="slip-slot" aria-hidden="true" />
      <div className="slip-window">
        <div className="slip-paper">
          <div className="slip-sheet">{children}</div>
        </div>
      </div>
    </div>
  )
}

// One line of it. `amount` when it isn't the item's whole price (somebody's
// part of it). `swipe`: useSwipeToDelete's bind for this row.
export function SlipItem({ item, color, note, amount = item.total_price, dim = false, onOpen, swipe, disabled = false }) {
  const { format } = useCurrency()
  const quantity = Number(item.quantity) || 1
  const suggested = Boolean(item.name_suggested && item.printed_name)
  return (
    <div className={`slip-item ${dim ? 'is-dim' : ''}`}>
      <div className="slip-item-fold">
        {swipe && (
          <button type="button" className="item-row-delete-action" {...swipe.deleteButton}>
            Remove
          </button>
        )}
        <button type="button" className="slip-item-row" aria-haspopup="dialog" disabled={disabled} onClick={onOpen} {...swipe?.row}>
          <span className="category-dot" style={{ background: color }} />
          <span className="slip-item-words">
            <span className="slip-item-name">
              <span className={suggested ? 'is-suggested' : undefined}>{item.name}</span>
              {quantity !== 1 && ` × ${quantity}`}
              {suggested && (
                <span className="item-name-mark">
                  <SuggestedIcon size={14} />
                  <span className="visually-hidden">Suggested name</span>
                </span>
              )}
            </span>{' '}
            {note && <span className="slip-item-note">{note}</span>}
          </span>{' '}
          <span className="slip-item-dots" aria-hidden="true" />
          <span className="slip-item-price mono">
            <RollingAmount text={format(amount)} />
          </span>
        </button>
      </div>
    </div>
  )
}
