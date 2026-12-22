// Curated ISO 4217 currencies supported across Spesa (default preference in
// Settings and per-group currency in Group Settings). No exchange rates or FX
// conversion — each group carries one currency code and cross-group views keep
// totals strictly separated by currency.
export const DEFAULT_CURRENCY = 'EUR'

export const CURRENCIES = [
  { code: 'EUR', symbol: '€', label: 'Euro' },
  { code: 'USD', symbol: '$', label: 'US Dollar' },
  { code: 'GBP', symbol: '£', label: 'British Pound' },
  { code: 'CHF', symbol: 'Fr.', label: 'Swiss Franc' },
  { code: 'JPY', symbol: '¥', label: 'Japanese Yen' },
  { code: 'CAD', symbol: 'CA$', label: 'Canadian Dollar' },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar' },
  { code: 'SEK', symbol: 'kr', label: 'Swedish Krona' },
  { code: 'NOK', symbol: 'kr', label: 'Norwegian Krone' },
  { code: 'DKK', symbol: 'kr', label: 'Danish Krone' },
  { code: 'PLN', symbol: 'zł', label: 'Polish Zloty' },
  { code: 'CZK', symbol: 'Kč', label: 'Czech Koruna' },
]

const CURRENCY_BY_CODE = new Map(CURRENCIES.map((c) => [c.code, c]))

export function normalizeCurrencyCode(code) {
  if (typeof code !== 'string') return DEFAULT_CURRENCY
  const trimmed = code.trim().toUpperCase()
  return /^[A-Z]{3}$/.test(trimmed) ? trimmed : DEFAULT_CURRENCY
}

export function currencySymbol(code) {
  const normalized = normalizeCurrencyCode(code)
  return CURRENCY_BY_CODE.get(normalized)?.symbol || `${normalized} `
}

export function currencyLabel(code) {
  const normalized = normalizeCurrencyCode(code)
  return CURRENCY_BY_CODE.get(normalized)?.label || normalized
}

export function formatMoney(amount, currencyCode = DEFAULT_CURRENCY) {
  const symbol = currencySymbol(currencyCode)
  return `${symbol}${(Number(amount) || 0).toFixed(2)}`
}

// Signed balance formatter using Unicode minus before the currency symbol
// (e.g. "−€12.34" / "+¥5000.00"), never "€-12.34".
export function formatSignedMoney(amount, currencyCode = DEFAULT_CURRENCY) {
  const num = Number(amount) || 0
  const sign = num < 0 ? '−' : '+'
  return `${sign}${formatMoney(Math.abs(num), currencyCode)}`
}
