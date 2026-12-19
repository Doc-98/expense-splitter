// Small, pure helpers for the stats pages — each replaces a nested
// filter-inside-a-loop that grew with bills × items on every render.

// { billId -> sum of its items' total_price } in one pass.
export function totalsByBill(items) {
  const totals = new Map()
  for (const item of items) totals.set(item.bill_id, (totals.get(item.bill_id) || 0) + Number(item.total_price))
  return totals
}

