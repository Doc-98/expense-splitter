import { parseJsonResponse } from '../parseJsonResponse'

// Shared by every cloud/local vision-model strategy (Gemini, Claude, Ollama)
// — kept in one place so the three don't quietly drift out of sync.
//
// `sourceKind` — 'image' (default), 'document' or 'text', from
// mediaKind.js's mediaKindFor() — only changes the opening sentence, since
// a receipt scanned as a PDF or a text/HTML export needs a different
// framing than "a photo" but the actual extraction rules below apply
// identically either way.
const INTROS = {
  image: 'You are reading a photo of a shopping/grocery receipt.',
  document: 'You are reading a shopping/grocery receipt from an uploaded document.',
  text: 'Below is the text of a shopping/grocery receipt — it may include HTML markup; ignore any tags and read only the visible text.',
}

// `categoryNames` is the group's own category list — when the model's
// already looking at the receipt to extract items, asking it to also guess
// each item's category is nearly free (same call, same attachment), and
// saves re-tagging a whole receipt by hand afterward. Omit it (or pass an
// empty list) to get the plain item-extraction prompt with no category
// section at all — used when a group has no categories yet, same as the
// bill-categorization wizard's own landing-page gate.
export function buildExtractionPrompt(categoryNames = [], sourceKind = 'image') {
  const hasCategories = categoryNames.length > 0
  const categoryList = categoryNames.map((name) => `"${name}"`).join(', ')

  const categorySection = hasCategories
    ? `

For each item, also suggest which of this household's own categories it most likely belongs to — based on its name, its brand, and its price (a €0.99 line is more likely a small snack than a bottle of wine, for instance). Choose ONLY from this exact list, or null if none clearly fit:
[${categoryList}]

Receipts abbreviate and generalize constantly — a line might read "FR ROSSA" for red fruit, or lump a whole counter under one word like "DELI" or the Italian "GASTRONOMIA" rather than naming the actual product. That's fine: you don't need to know exactly what the item is, just its most likely broad category. Use null whenever you're not reasonably confident — every item gets reviewed by a person after scanning anyway, so a confidently wrong guess is worse than an honest blank.`
    : ''

  return `${INTROS[sourceKind] || INTROS.image} Extract every purchased line item.

Return ONLY a JSON object, no other text, no markdown fences, in exactly this shape:
{"items": [{"name": "string", "quantity": number, "line_total": number${hasCategories ? ', "category": "string from the list below, or null"' : ''}}], "total": number or null}
${categorySection}

Rules:
- "line_total" is the price of the whole line as printed, for all its units together (3 for 1.00 is quantity 3, line_total 1.00). Only if the receipt prints nothing but a price per unit, multiply it by the quantity.
- "quantity" defaults to 1 if not shown. An item sold by weight has quantity 1.
- "total" is the receipt's own final total, copied as printed, never added up yourself. Not the subtotal, and not the cash handed over. Use null if it isn't there or can't be read.
- Ignore subtotals, tax lines, totals, payment method, loyalty program text, and store header/footer info.
- Service, cover, delivery and tip charges are items too, when the receipt's total includes them.
- Use plain item names (clean up obvious abbreviations, otherwise keep as printed).
- Discounts are often printed on their own row, right below the item they apply to: "SCONTO -0.50", or nothing but the negative amount ("-0.50" or "0.50-"). When one is clearly tied to one specific item, subtract it from that item's line_total instead of listing it separately. If you can't confidently tell which item a discount belongs to, include it as its own line with a negative line_total and a name like "Discount" — never drop it silently.
- If you cannot read the receipt at all, return {"items": [], "total": null}.`
}

// The same shape as a JSON Schema, for the services that can hold the model to
// it. The category stays any text here; readExtraction checks it.
export function extractionSchema(categoryNames = []) {
  const item = {
    name: { type: 'string' },
    quantity: { type: 'number' },
    line_total: { type: 'number' },
    ...(categoryNames.length > 0 && { category: { type: ['string', 'null'] } }),
  }
  return strictObject({
    items: { type: 'array', items: strictObject(item) },
    total: { type: ['number', 'null'] },
  })
}

function strictObject(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false }
}

// One item of the answer, in the shape every strategy returns. A category is matched against the group's actual names,
// case-insensitive, and never anything the model invented outside that list
// (same as parseClassifyResponse() in billCategorization/classifyPrompt.js);
// null when there's no match.
function toItem({ name, quantity, line_total, category }, categoryNames) {
  const count = Number(quantity) > 0 ? Number(quantity) : 1
  const lineTotal = Number(line_total) || 0
  const wanted = typeof category === 'string' ? category.trim().toLowerCase() : null
  return {
    name,
    quantity: count,
    unit_price: Math.round((lineTotal / count) * 100) / 100,
    total_price: lineTotal,
    ...(categoryNames.length > 0 && { category: categoryNames.find((c) => c.toLowerCase() === wanted) || null }),
  }
}

// The model's answer as { items, total }.
export function readExtraction(rawText, categoryNames = []) {
  const { items, total } = parseJsonResponse(rawText)
  return {
    items: (items || []).map((item) => toItem(item, categoryNames)),
    total: typeof total === 'number' ? total : null,
  }
}

const WHOLE_OBJECT = /\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\}/g

// The items already complete in an answer that's still arriving.
export function readItemsSoFar(text, categoryNames = []) {
  const list = /"items"\s*:\s*\[/.exec(text)
  if (!list) return []
  const items = []
  for (const [json] of text.slice(list.index + list[0].length).matchAll(WHOLE_OBJECT)) {
    try {
      items.push(toItem(JSON.parse(json), categoryNames))
    } catch {
      return items
    }
  }
  return items
}

// An `onText` for aiClients.js that hands `onItems` all the items so far,
// each time there's one more.
export function itemsAsTheyCome(onItems, categoryNames) {
  if (!onItems) return undefined
  let count = 0
  return (text) => {
    const items = readItemsSoFar(text, categoryNames)
    if (items.length <= count) return
    count = items.length
    onItems(items)
  }
}
