import { useCurrency } from '../context/CurrencyContext'

// Says when a scan's items don't add up to the total printed on the receipt.
// `label`: which receipt it is, when there are several.
export default function ReceiptTotalCheck({ items, receipt, label }) {
  const { format } = useCurrency()
  return (
    <p className="status-error" role="status">
      {label ? `${label}: the` : 'The'} items add up to <span className="mono">{format(items)}</span>, but the receipt says{' '}
      <span className="mono">{format(receipt)}</span>. Check for a missing or misread line, or tax added at the end.
    </p>
  )
}
