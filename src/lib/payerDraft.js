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
  // What's still to assign: positive while short of the total, negative once
  // past it. A refund's total is negative, so there it's measured the other
  // way round.
  const gap = Math.round((roundedBillTotal - roundedEntered) * 100) / 100
  const remaining = sumsMatch ? 0 : roundedBillTotal < 0 ? -gap : gap
  return { roundedEntered, roundedBillTotal, remaining, hasAnyPayer, sumsMatch, isValid: hasAnyPayer && sumsMatch }
}
