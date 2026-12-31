import { supabase } from '../supabaseClient'
import { fetchAllRows } from './fetchAllRows'
import { roundCents } from './money'

// Bringing bills in from another app: all at once, in one step the database
// either does or doesn't (add_import() in schema.sql), and taken back the
// same way.

export async function fetchImportGroup(groupId) {
  const { data, error } = await supabase.from('groups').select('name, currency_code, admin_id').eq('id', groupId).single()
  if (error) throw error
  return data
}

// What a group has already, as splitwisePlan.js needs it.
export async function fetchWhatsHere(groupId) {
  const all = (table, columns, order) =>
    fetchAllRows(() => supabase.from(table).select(columns, { count: 'exact' }).eq('group_id', groupId).order(order))
  const [billRows, paymentRows, entryRows] = await Promise.all([
    all('bills', 'id, title, note, created_at, paid_by, items(total_price)', 'id'),
    all('payments', 'id, from_member, to_member, amount, created_at, turned_bills(title:bill->>title, note:bill->>note)', 'id'),
    all('import_entries', 'entry_key, bill_id, payment_id', 'entry_key'),
  ])

  const bills = billRows.map((b) => ({
    id: b.id,
    title: b.title,
    note: b.note,
    at: b.created_at,
    payer: b.paid_by,
    total: b.items.reduce((sum, item) => sum + roundCents(item.total_price), 0),
  }))
  const payments = paymentRows.map((p) => ({
    id: p.id,
    from: p.from_member,
    to: p.to_member,
    amount: roundCents(p.amount),
    at: p.created_at,
    // It was a bill, and the file still says so.
    ...(p.turned_bills && { ...p.turned_bills, payer: p.from_member, total: roundCents(p.amount) }),
  }))
  bills.push(...payments.filter((p) => 'title' in p))
  const byId = new Map([...bills, ...payments].map((thing) => [thing.id, thing]))
  return { byKey: new Map(entryRows.map((e) => [e.entry_key, byId.get(e.bill_id ?? e.payment_id) ?? null])), bills, payments }
}

// The last one that still has something in the group, or null.
export async function fetchLastImport(groupId) {
  const { data, error } = await supabase
    .from('imports')
    .select('id, created_by, created_at, bill_count, payment_count, import_entries!inner(entry_key)')
    .eq('group_id', groupId)
    .limit(1, { referencedTable: 'import_entries' })
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw error
  const [last] = data
  return last ? { id: last.id, createdBy: last.created_by, at: last.created_at, bills: last.bill_count, payments: last.payment_count } : null
}

export async function addImport(request) {
  const { error } = await supabase.rpc('add_import', request)
  if (error) throw error
}

export async function undoImport(importId, groupId) {
  const { error } = await supabase.rpc('undo_import', { target_import_id: importId })
  if (!error) return
  if (!error.message?.includes('Import not found')) throw error
  // Gone already: asked for twice, or the first answer never got here. Unless
  // it's the group that can't be seen any more.
  const { data, error: groupError } = await supabase.from('groups').select('id').eq('id', groupId).maybeSingle()
  if (groupError) throw groupError
  if (!data) throw new Error("you're not in this group any more.")
}
