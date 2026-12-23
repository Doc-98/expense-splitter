import { useCallback, useContext, useMemo, useState } from 'react'
import { CurrencyContext } from './CurrencyContext'
import { CURRENCIES, DEFAULT_CURRENCY, currencySymbol, formatMoney, normalizeCurrencyCode } from '../lib/currency'

const STORAGE_KEY = 'spesa-currency'

function readStoredCode() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return CURRENCIES.some((c) => c.code === stored) ? stored : DEFAULT_CURRENCY
  } catch {
    return DEFAULT_CURRENCY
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

  const symbol = currencySymbol(code)
  // Every call site formats money through this rather than concatenating
  // the symbol by hand — one place to get right. Built once per code (not
  // per useCurrency() call) so the context value stays referentially stable
  // and consumers only re-render when the currency actually changes.
  const format = useCallback((amount) => formatMoney(amount, code), [code])

  const value = useMemo(() => ({ code, defaultCode: code, symbol, setCurrency, format }), [code, symbol, setCurrency, format])

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>
}

// Overrides CurrencyContext inside a subtree (e.g. a group route) so every
// child calling useCurrency() formats amounts in that group's currency_code
// while still falling back to the user's default currency until loaded.
export function CurrencyOverride({ code, children }) {
  const parent = useContext(CurrencyContext)
  const effectiveCode = code ? normalizeCurrencyCode(code) : parent?.code || DEFAULT_CURRENCY
  const symbol = currencySymbol(effectiveCode)
  const setCurrency = parent?.setCurrency
  // The person's own currency, still reachable inside a group's pages.
  const defaultCode = parent?.defaultCode || parent?.code || DEFAULT_CURRENCY
  const format = useCallback((amount) => formatMoney(amount, effectiveCode), [effectiveCode])

  const value = useMemo(
    () => ({ code: effectiveCode, defaultCode, symbol, setCurrency, format }),
    [effectiveCode, defaultCode, symbol, setCurrency, format]
  )

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>
}
