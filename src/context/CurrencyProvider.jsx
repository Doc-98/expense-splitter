import { useCallback, useMemo, useState } from 'react'
import { CURRENCIES, CurrencyContext } from './CurrencyContext'

const STORAGE_KEY = 'spesa-currency'
const DEFAULT_CODE = 'EUR'

function readStoredCode() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return CURRENCIES.some((c) => c.code === stored) ? stored : DEFAULT_CODE
  } catch {
    return DEFAULT_CODE
  }
}

export function CurrencyProvider({ children }) {
  const [code, setCode] = useState(readStoredCode)

  const setCurrency = useCallback((newCode) => {
    setCode(newCode)
    try {
      localStorage.setItem(STORAGE_KEY, newCode)
    } catch {
      // best-effort persistence, same as every other local setting in this app
    }
  }, [])

  const symbol = CURRENCIES.find((c) => c.code === code)?.symbol || '€'
  // Every call site formats money through this rather than concatenating
  // the symbol by hand — one place to get right. Built once per symbol (not
  // per useCurrency() call) so the context value stays referentially stable
  // and consumers only re-render when the currency actually changes.
  const format = useCallback((amount) => `${symbol}${(Number(amount) || 0).toFixed(2)}`, [symbol])

  const value = useMemo(() => ({ code, symbol, setCurrency, format }), [code, symbol, setCurrency, format])

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>
}
