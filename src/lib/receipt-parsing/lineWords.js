// The words receipts use around the items (totals, taxes, payments), in
// English, Italian, German, French and Spanish.
//
// Matched as whole words: looking for "iva" or "carta" inside others threw away
// olives and cashews. Words no product uses ("totale", "bancomat") count
// anywhere in the line, since a photo can leave junk before them; ones a
// product might ("total", "card", "bar") only as the line's label.

// Lowercase, no accents or punctuation, and digits read in place of letters
// put right ("T0TALE").
function normalize(name) {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .split(/[^\p{L}\d%]+/u)
    .map((word) => (/\p{L}/u.test(word) ? word.replace(/0/g, 'o').replace(/1/g, 'l') : word))
    .filter(Boolean)
    .join(' ')
}

const SUBTOTAL_RE = /\b(sub ?total[ei]?|sous total|zwischensumme|totale? parziale|parziale|total (before|excl\p{L}*|ht))\b/u

// After a bare "total" only words that go with it: "Total Clean" and "Total 5%
// yoghurt" are products.
const TOTAL_TAIL =
  '( (due|amount|sale|order|price|bill|general|ttc|incl.*|including.*|for .*|a pagar|a payer|to pay|\\d+ (items?|articles?|articulos?|artikel).*|euro?|usd|gbp|chf|\\S{1,2}(?! ?%)))*$'
const TOTAL_RE = new RegExp(
  `^((importo |importe |montant |suma |net )?total|summe|gesamt(summe)?|zu zahlen|(net )?a payer|montant du|importe|importo( pagato| dovuto)?|da pagare|to pay)${TOTAL_TAIL}` +
    '|\\b(totale|grand total|gesamtbetrag|amount due|balance due)\\b'
)

// "Total discounts", "Total VAT": a recap, neither an item nor the total.
const RECAP_RE = /\btotale? (sconti?|risparmi\p{L}*|discounts?|savings|remises?|descuentos?|iva|vat|tax|tva|mwst|imposta|imponibile|articoli|items)\b/u

const DISCOUNT_RE =
  /\b(sconto|sconti|discount|offerta|promo\p{L}*|coupon|buono|voucher|rabatt|remise|descuento|reduction|savings?|risparmio|abbuono|off)\b/u

const BOILERPLATE = [
  // Taxes. "City tax" and the like are real charges, so not any "tax".
  /\b(iva|vat|tva|mwst|ust|imponibile)\b/,
  /^((sales|state|local|incl\p{L}*) )?tax(es)?( \d.*)?$/u,
  // Payments and change.
  /\b(pagament[oi]|contant[ei]|bancomat|mastercard|ruckgeld|kartenzahlung|girocard|efectivo|carta di (credito|debito))\b/,
  /^(cash|payment|pagato|paid|resto|change|balance|visa|maestro|amex|american express|paypal|satispay|apple pay|google pay|gegeben|especes|rendu|cambio|tarjeta|carte bancaire)( (due|given|tendered|received|back|by|con|method|card|credit|debit|credito|debito|contactless|electron|cash|euro?|usd|gbp|chf|[x\d]{2,}))*$/,
  /^(carta|card)( (di )?(credito|debito|credit|debit|payment|bancomat|prepagata|fedelta|\d{4}).*)?$/,
  /^(credit|debit) card\b/,
  // Too ordinary as words to drop unless they're the whole line.
  /^(bar|cb|ec|cassa|euro?|importo euro)$/,
  // The rest of the furniture.
  /^(you saved|hai risparmiato)\b/,
  /^(scontrino|ricevuta|cassiere|grazie|thank you|thanks|danke|merci|gracias)\b/,
]

// In a photo, whatever is left of the paper often reads as a stray mark or two
// ("3 TOTALE", "~ 3 CASH"), so a label counts after those as well.
function matches(name, test) {
  const words = normalize(name)
  return test(words) || test(words.replace(/^(\S{1,2} ){1,2}/, ''))
}

const isTotalLabel = (words) => TOTAL_RE.test(words) && !SUBTOTAL_RE.test(words) && !RECAP_RE.test(words)
const isBoilerplateLabel = (words) => RECAP_RE.test(words) || BOILERPLATE.some((re) => re.test(words))

// Costs added below the subtotal that somebody has to pay for.
const CHARGE_RE = /\b(coperto|servizio|service|cover charge|delivery|consegna|spedizione|shipping|livraison|tip|gratuity|mancia|propina|lieferung)\b/

export const isCharge = (name) => CHARGE_RE.test(normalize(name))
export const isDiscount = (name) => DISCOUNT_RE.test(normalize(name))
export const isSubtotal = (name) => matches(name, (words) => SUBTOTAL_RE.test(words))
export const isTotal = (name) => matches(name, isTotalLabel)
export const isBoilerplate = (name) => matches(name, isBoilerplateLabel)
