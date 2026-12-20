import { createContext, useContext } from 'react'
import { CURRENCIES } from '../lib/currency'

// Context object, currency list and hook, kept apart from
// CurrencyProvider.jsx so that file exports only components (what React
// Fast Refresh needs), while every consumer keeps this import path.
export const CurrencyContext = createContext(null)
export { CURRENCIES }

// Returns { code, symbol, setCurrency, format } — format(amount) is built
// by the provider, so it's the same function across renders.
export function useCurrency() {
  return useContext(CurrencyContext)
}
