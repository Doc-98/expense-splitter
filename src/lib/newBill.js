import { generateUuid } from './uuid'
import { scannedItemFields } from './itemMath'
import { loadErrorMessage } from './loadErrorMessage'

// What the new bill page (pages/NewBill.jsx) works with before anything is
// saved: a list of items kept on the page, then one save that writes the
// whole bill.
//
// An item is { id, name, unit_price, quantity, total_price, category_id,
// buyerIds, scanned, printed_name, name_suggested, named }. category_id null means the bill's own category;
// buyerIds null means the bill's own "Split with", so changing that
// changes every item nobody has touched. `named`: a person decided on its name,
// so it's worth remembering for the next scan (itemRenames.js). `asRead`: its
// name without the group's own one (withGroupNames).

export function makeItem(fields, { scanned = false } = {}) {
  return { category_id: null, buyerIds: null, ...fields, id: generateUuid(), scanned }
}

export function itemsFromScan(parsed, categories, billCategoryId) {
  return parsed.map((p) => {
    const asRead = p.asRead && { name: p.asRead.name, name_suggested: p.asRead.suggested }
    return makeItem({ ...scannedItemFields(p, categories, billCategoryId), ...(asRead && { asRead }) }, { scanned: true })
  })
}

export function itemsTotal(items) {
  return Math.round(items.reduce((sum, it) => sum + Number(it.total_price), 0) * 100) / 100
}

// Writes a whole bill: the bill, its items, then who splits them. Every id
// was made on this device, so nothing has to be read back in between.
//
// It's several requests, so if one fails the bill is removed again (its
// items and shares go with it) and the person can simply press Save once
// more. When even that removal can't get through, `retry: true` on the next
// attempt clears the leftover first: the bill keeps the same id for as long
// as the page is open, so a retry never makes a second one. That also
// covers a bill that was saved but whose answer got lost on the way.
//
// `bill`: { id, groupId, title, note, paidBy, payers, categoryId, createdAt,
// createdBy, defaultBuyerIds, items } with buyerIds filled in on each item.
// `payers` ([{ member_id, amount }]) when several people paid: paidBy is null then.
// Resolves to { error }, null when saved.
export async function saveNewBill(supabase, bill, { retry = false } = {}) {
  const removeBill = () => removeNewBill(supabase, bill.id)
  let started = false
  try {
    if (retry) await removeBill()

    started = true
    await insert(supabase, 'bills', {
      id: bill.id,
      group_id: bill.groupId,
      title: bill.title,
      note: bill.note || null,
      paid_by: bill.paidBy,
      category_id: bill.categoryId || null,
      default_buyer_ids: bill.defaultBuyerIds,
      created_by: bill.createdBy,
      created_at: bill.createdAt,
    })
    if (bill.payers?.length) {
      await insert(supabase, 'bill_payers', bill.payers.map((p) => ({ bill_id: bill.id, ...p })))
    }
    if (bill.items.length) {
      const scanned = bill.items.some((it) => it.printed_name)
      await insert(
        supabase,
        'items',
        bill.items.map((it) => ({
          id: it.id,
          bill_id: bill.id,
          name: it.name,
          unit_price: it.unit_price,
          quantity: it.quantity,
          total_price: it.total_price,
          category_id: it.category_id || null,
          ...(scanned && { printed_name: it.printed_name || null, name_suggested: Boolean(it.name_suggested) }),
        }))
      )
      const shares = bill.items.flatMap((it) => it.buyerIds.map((id) => ({ item_id: it.id, member_id: id, shares: 1 })))
      if (shares.length) await insert(supabase, 'item_shares', shares)
    }
    return { error: null }
  } catch (err) {
    if (started) {
      try {
        await removeBill()
      } catch {
        // The next attempt clears it (see `retry` above).
      }
    }
    return { error: `Couldn't save this bill: ${loadErrorMessage(err)}` }
  }
}

// Takes back a bill this page made: its items and shares go with it.
export async function removeNewBill(supabase, id) {
  const { error } = await supabase.from('bills').delete().eq('id', id)
  if (error) throw error
}

async function insert(supabase, table, rows) {
  const { error } = await supabase.from(table).insert(rows)
  if (error) throw error
}
