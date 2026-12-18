import { createContext, useContext } from 'react'

// Context object, currency list and hook, kept apart from
// CurrencyProvider.jsx so that file exports only a component (what React
// Fast Refresh needs), while every consumer keeps this import path.
export const CurrencyContext = createContext(null)

// A curated set of major currencies, not the full ISO 4217 list — this is
// a display preference (which symbol to show), not real multi-currency
// support with conversion, so there's no benefit to an exhaustive list
// nobody asked for.
export const CURRENCIES = [
  { code: 'EUR', symbol: '€', label: 'Euro' },
  { code: 'USD', symbol: '$', label: 'US Dollar' },
  { code: 'GBP', symbol: '£', label: 'British Pound' },
  { code: 'CHF', symbol: 'Fr.', label: 'Swiss Franc' },
  { code: 'JPY', symbol: '¥', label: 'Japanese Yen' },
  { code: 'CAD', symbol: 'CA$', label: 'Canadian Dollar' },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar' },
]

// Returns { code, symbol, setCurrency, format } — format(amount) is built
// by the provider, so it's the same function across renders.
export function useCurrency() {
  return useContext(CurrencyContext)
}
