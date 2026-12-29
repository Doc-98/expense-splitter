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
  const text = Math.abs(Number(amount) || 0).toFixed(2)
  // A refund's minus goes before the symbol, as in the notifications.
  const sign = Number(amount) < 0 && text !== '0.00' ? '-' : ''
  return `${sign}${currencySymbol(currencyCode)}${text}`
}

// A balance in words, never with a plus or minus sign (a brand rule): the
// direction for a caption, or the whole phrase for a line of text.
export function balanceDirection(amount) {
  // Rounded the same both ways: on its own, Math.round takes -0.5 to 0.
  const value = Number(amount) || 0
  const cents = Math.sign(value) * Math.round(Math.abs(value) * 100)
  return cents > 0 ? "you're owed" : cents < 0 ? 'you owe' : 'all even'
}

export function balancePhrase(amount, formatAbsolute) {
  const direction = balanceDirection(amount)
  return direction === 'all even' ? direction : `${direction} ${formatAbsolute(Math.abs(Number(amount)))}`
}
