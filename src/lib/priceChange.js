import { supabase } from '../supabaseClient'
import { fetchAllRows } from './fetchAllRows'
import { monthRange } from './monthStory'

const MONTHS_BACK = 6
const SMALLEST = 2 // percent
const LARGEST = 60

const sameName = (name) => name.trim().toLowerCase().replace(/\s+/g, ' ')
const cents = (price) => Math.round(Number(price) * 100)

// Something you buy regularly whose price moved this month, or null.
//
// Careful on purpose, since a wrong "went up 40%" is worse than none. It has
// to have cost exactly the same on at least two earlier bills (which leaves
// out whatever is sold by weight, where the price only says how much was
// bought), and to have moved by a believable amount.
// `rows`: { name, unitPrice, billId, at: Date }.
export function findPriceChange(rows, month) {
  const { start, end } = monthRange(month)
  const byName = new Map()
  for (const row of rows) {
    if (!row.name?.trim() || !(cents(row.unitPrice) > 0) || row.at >= end) continue
    const key = sameName(row.name)
    if (!byName.has(key)) byName.set(key, [])
    byName.get(key).push(row)
  }

  let best = null
  for (const bought of byName.values()) {
    bought.sort((a, b) => a.at - b.at)
    const before = bought.filter((r) => r.at < start)
    const latest = bought.at(-1)
    if (latest.at < start || new Set(before.map((r) => r.billId)).size < 2) continue
    const old = cents(before[0].unitPrice)
    if (before.some((r) => cents(r.unitPrice) !== old)) continue
    const percent = Math.round(((cents(latest.unitPrice) - old) / old) * 100)
    if (Math.abs(percent) < SMALLEST || Math.abs(percent) > LARGEST) continue
    if (!best || Math.abs(percent) > Math.abs(best.percent)) {
      best = { name: latest.name.trim(), from: old / 100, to: cents(latest.unitPrice) / 100, percent }
    }
  }
  return best
}

// Every item you had a share in up to the end of the month, going back far
// enough to know what things used to cost. `groups`: { id, member_id }, where
// member_id is you.
export async function fetchPriceRows(groups, month) {
  if (groups.length === 0) return []
  const rows = await fetchAllRows(() =>
    supabase
      .from('items')
      .select('id, name, unit_price, bill_id, bills!inner(title, created_at), item_shares!inner(member_id)', { count: 'exact' })
      .in('item_shares.member_id', groups.map((g) => g.member_id))
      // Adds nothing to the answer, but lets the database find the bills by group and date.
      .in('bills.group_id', groups.map((g) => g.id))
      .gte('bills.created_at', monthRange(month, -MONTHS_BACK).start.toISOString())
      .lt('bills.created_at', monthRange(month).end.toISOString())
      .order('id')
  )
  // An item named like its bill is usually the whole bill, saved with just an
  // amount: dinners out, not a price.
  const bought = rows.filter((r) => sameName(r.name ?? '') !== sameName(r.bills.title ?? ''))
  return bought.map((r) => ({ name: r.name, unitPrice: r.unit_price, billId: r.bill_id, at: new Date(r.bills.created_at) }))
}
