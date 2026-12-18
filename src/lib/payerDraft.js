import { parseNumber } from './parseNumber'

// MultiPayerModal's one bit of actual logic, kept in its own module so it's
// testable without a browser/React (and so the component file exports only
// components, as React Fast Refresh needs).
export function validatePayerDraft(draft, billTotal) {
  const enteredTotal = Object.values(draft).reduce((sum, v) => sum + (parseNumber(v) || 0), 0)
  const roundedEntered = Math.round(enteredTotal * 100) / 100
  const roundedBillTotal = Math.round(Number(billTotal) * 100) / 100
  const hasAnyPayer = Object.keys(draft).length > 0
  const sumsMatch = Math.abs(roundedEntered - roundedBillTotal) < 0.01
  return { roundedEntered, roundedBillTotal, hasAnyPayer, sumsMatch, isValid: hasAnyPayer && sumsMatch }
}
