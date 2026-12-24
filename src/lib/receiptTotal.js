import { itemsTotal } from './newBill'

const differs = (a, b) => Math.abs(a - b) >= 0.005

// Where the items don't add up to the total printed on the receipt, so
// something was missed or misread. `receipts`: [{ id, total }], total null
// (or missing) when the scan didn't find one. `items` carry the receiptId
// they came from; one typed in by hand has none.
//
// Returns [{ id, items, receipt }] with both sums, empty when all is well. An
// item typed in to fill a gap can belong to any of several receipts, so the
// bill as a whole adding up settles it too. So does it when a long receipt was
// photographed in parts, with the total only on the last.
export function receiptMismatches(receipts, items) {
  const read = receipts.filter((r) => Number.isFinite(r.total))
  if (!read.length) return []
  const printed = itemsTotal(read.map((r) => ({ total_price: r.total })))
  if (!differs(printed, itemsTotal(items))) return []
  return read
    .map((r) => ({
      id: r.id,
      items: itemsTotal(receipts.length === 1 ? items : items.filter((it) => it.receiptId === r.id)),
      receipt: r.total,
    }))
    .filter((m) => differs(m.items, m.receipt))
}
