const cents = (n) => Math.round(n * 100) / 100

// Editing one of an item's three money fields, keeping
// unit_price * quantity === total_price true after every edit:
//   - unit_price or quantity: the total follows
//   - total_price: the unit price follows, and the quantity stays. A
//     scanned "2x Milk, 1.29 each" corrected to a total of 3 should read
//     2 × 1.50, not keep a 1.29 that disagrees with the total.
// Any other field is just set. Returns the fields to change.
export function itemFieldPatch(item, field, value) {
  const patch = { [field]: value }
  // Typed by a person, so no longer an AI's suggestion.
  if (field === 'name' && item.name_suggested) patch.name_suggested = false
  const quantity = Number(item.quantity) || 1
  if (field === 'unit_price') patch.total_price = cents(value * quantity)
  else if (field === 'quantity') patch.total_price = cents((Number(item.unit_price) || 0) * value)
  else if (field === 'total_price') patch.unit_price = cents(value / quantity)
  return patch
}

// A scan service's item as item fields. The category is matched by name
// against the group's own (the service was given exactly those names, so
// this only covers a change of capitals); null when there's no match. The
// total is the one printed for the line where there is one: 3 for 1.00 is
// 0.33 each, which only multiplies back to 0.99.
//
// `billCategoryId`: the bill's own category. Only without one does the item get
// `pastCategory` (see withPastCategories).
export function scannedItemFields(parsed, categories, billCategoryId = null) {
  const unitPrice = Number(parsed.unit_price) || 0
  const quantity = Number(parsed.quantity) || 1
  const name = parsed.category || (billCategoryId ? null : parsed.pastCategory)
  const wanted = typeof name === 'string' ? name.toLowerCase() : null
  return {
    name: parsed.name || 'Item',
    unit_price: unitPrice,
    quantity,
    total_price: Number.isFinite(parsed.total_price) ? cents(parsed.total_price) : cents(unitPrice * quantity),
    printed_name: parsed.printed || null,
    name_suggested: Boolean(parsed.suggested),
    category_id: (wanted && categories.find((c) => c.name.toLowerCase() === wanted)?.id) || null,
  }
}
