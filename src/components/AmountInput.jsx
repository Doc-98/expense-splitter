import { useCurrency } from '../context/CurrencyContext'
import { AMOUNT_INPUT_PATTERN } from '../lib/parseNumber'

// A bill's total, typed: as big as the figure it is, and as wide as what's
// in it.
export default function AmountInput({ value, onChange, ...input }) {
  const { symbol } = useCurrency()
  return (
    <label className={`split-total mono ${value.length > 8 ? 'is-long' : ''}`}>
      <span aria-hidden="true">{symbol}</span>
      <input
        type="text"
        inputMode="decimal"
        pattern={AMOUNT_INPUT_PATTERN}
        aria-label="Amount"
        placeholder="0.00"
        value={value}
        style={{ width: `${value.length || 4}ch` }}
        onChange={(e) => onChange(e.target.value)}
        {...input}
      />
    </label>
  )
}
