import { supabase } from '../supabaseClient'
import { groupViewCache } from './groupViewCache'
import { fetchGroupBills } from './groupViewSnapshot'
import { fetchAllGroupMembers } from './members'
import { generateUuid } from './uuid'

// Bills that were only money handed over, turned into payments and back
// (turn_into_payments() and turn_into_bills() in schema.sql). Which ones they
// are is handedMoney.js's.

// How many ids fit in one address.
export const AT_ONCE = 100

export async function fetchBillsAndPeople(groupId) {
  const [bills, members] = await Promise.all([fetchGroupBills(supabase, groupId), fetchAllGroupMembers(groupId)])
  return { bills, members }
}

// What to ask for, once: the same again after a lost answer turns nothing
// twice. [{ bill_id, payment_id }]
export const asPayments = (billIds) => billIds.map((id) => ({ bill_id: id, payment_id: generateUuid() }))

export async function turnIntoPayments(groupId, turning) {
  const { error } = await supabase.rpc('turn_into_payments', { target_group_id: groupId, turning })
  if (error) throw error
  const gone = new Set(turning.map((t) => t.bill_id))
  changeListed(groupId, (bills) => bills.filter((b) => !gone.has(b.id)))
}

export async function turnIntoBills(groupId, paymentIds) {
  const { error } = await supabase.rpc('turn_into_bills', { target_group_id: groupId, payment_ids: paymentIds })
  if (error) throw error
}

// Remembers that these are bills, whatever they look like, or forgets it.
export async function sayRealBills(groupId, billIds, real = true) {
  for (let i = 0; i < billIds.length; i += AT_ONCE) {
    const { error } = await supabase
      .from('bills')
      .update({ real_bill: real })
      .in('id', billIds.slice(i, i + AT_ONCE))
    if (error) throw error
  }
  const said = new Set(billIds)
  changeListed(groupId, (bills) => bills.map((b) => (said.has(b.id) ? { ...b, real_bill: real } : b)))
}

// The group page's own list, until it loads again.
export function changeListed(groupId, change) {
  const view = groupViewCache.get(groupId)
  if (view?.bills) groupViewCache.set(groupId, { ...view, bills: change(view.bills) })
}
