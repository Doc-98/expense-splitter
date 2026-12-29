import { itemFieldPatch, scannedItemFields } from './itemMath'
import { keptName, printedNameBack } from './itemNames'
import { saveRenames } from './itemRenames'
import { useState } from 'react'
import { supabase } from '../supabaseClient'
import { loadErrorMessage } from './loadErrorMessage'
import { createKeyedQueue } from './keyedQueue'

// Every change the bill page makes to its items: adding one (by hand or a
// whole scanned receipt), editing it, who shares it, removing it, and
// putting one amount in place of all of them. Takes what useBillData returns
// plus who new items are split with (`defaultBuyerIds`), and the bill's own
// category, which scanned items fall back to.
export function useBillItemActions({
  groupId,
  billId,
  billTitle,
  items,
  setItems,
  refreshItems,
  setError,
  deletingIdsRef,
  buyerWritesPendingRef,
  defaultBuyerIds,
  billCategoryId,
  categories,
}) {
  // Per-item queue of pending buyer writes — see queueBuyerWrite.
  const [enqueueBuyerWrite] = useState(createKeyedQueue)

  // Resolves to the new item, or null (the error is on the page by then).
  async function insertItem({ buyerIds, ...fields }) {
    const { data: inserted, error: insertError } = await supabase
      .from('items')
      .insert({ category_id: null, ...fields, bill_id: billId })
      .select()
      .single()
    if (insertError) {
      setError(insertError.message)
      return null
    }
    if (buyerIds.length) {
      const { error: sharesError } = await supabase
        .from('item_shares')
        .insert(buyerIds.map((id) => ({ item_id: inserted.id, member_id: id, shares: 1 })))
      // The item itself exists either way: a failure here just leaves it
      // with nobody, fixable from its own sheet, not worth losing it over.
      if (sharesError) setError(sharesError.message)
    }
    return inserted
  }

  // `item`: its own fields, and `buyerIds`, whoever new ones default to
  // when left out.
  async function addItem(item) {
    if (await insertItem({ buyerIds: defaultBuyerIds, ...item })) refreshItems()
  }

  // One amount instead of everything listed. The new one goes in first, so
  // nothing is lost if the rest fails.
  async function replaceWithOne({ name, amount, buyerIds }) {
    const before = items
    const inserted = await insertItem({ name, unit_price: amount, quantity: 1, total_price: amount, buyerIds })
    if (!inserted) return
    if (!(await removeItems(before))) await supabase.from('items').delete().eq('id', inserted.id)
    refreshItems()
  }

  // All of these or none. Resolves to whether it did.
  async function removeItems(chosen) {
    const ids = chosen.map((it) => it.id)
    ids.forEach((id) => deletingIdsRef.current.add(id))
    const { error: deleteError } = await supabase.from('items').delete().in('id', ids)
    if (!deleteError) return true
    ids.forEach((id) => deletingIdsRef.current.delete(id))
    setError(`Couldn't remove the items: ${loadErrorMessage(deleteError)}`)
    return false
  }

  // Resolves to whether they were added.
  async function addScannedItems(parsedItems, { replacing = null } = {}) {
    // One bulk insert for every item, then one bulk insert for every item's
    // shares — not a sequential per-item await loop (that used to mean up
    // to two round trips *per scanned item*, so a 20+ item receipt could
    // take several seconds to fully save, wide open the whole time to
    // navigating away or deleting the bill mid-save; see useBillData's own
    // not-found handling for what used to happen when that race was lost).
    // Every scanned item shares the exact same defaultBuyerIds, so
    // batching doesn't change what gets assigned to whom, just how many
    // requests it takes to get there.
    const itemRows = parsedItems.map((p) => {
      const fields = scannedItemFields(p, categories, billCategoryId)
      // Nothing the model was confident enough to name on its own (including
      // every item from the OCR-only strategy, which never suggests one at
      // all) falls back to whatever category was already set on the bill
      // itself, if any — chosen by a person before scanning, presumably
      // because most of what's on this particular receipt is that kind of
      // thing. Only when the bill has no category either does the item end
      // up genuinely uncategorized, same as before.
      return { bill_id: billId, ...fields, category_id: fields.category_id || billCategoryId || null }
    })
    if (!itemRows.length) return false

    const { data: inserted, error: insertError } = await supabase.from('items').insert(itemRows).select()
    if (insertError) {
      setError(insertError.message)
      return false
    }

    if (defaultBuyerIds.length) {
      const shareRows = (inserted || []).flatMap((item) =>
        defaultBuyerIds.map((id) => ({ item_id: item.id, member_id: id, shares: 1 }))
      )
      // The items themselves exist either way — a failure here just leaves
      // them unassigned, fixable from each one's sheet, not worth losing
      // the scanned items over.
      if (shareRows.length) {
        const { error: sharesError } = await supabase.from('item_shares').insert(shareRows)
        if (sharesError) setError(sharesError.message)
      }
    }
    if (replacing) await removeItems(replacing)
    refreshItems()
    return true
  }

  // Buyer changes show at once (optimistic), and each item's writes run one
  // after another: several quick taps must reach the server in the order
  // they were made. The items reload once an item's last queued write is done —
  // it confirms what's shown, or puts back the truth if a write failed.
  function setItemShares(itemId, update) {
    setItems((current) => current.map((it) => (it.id === itemId ? { ...it, item_shares: update(it.item_shares) } : it)))
  }

  function queueBuyerWrite(itemId, write) {
    const pending = buyerWritesPendingRef.current
    pending.set(itemId, (pending.get(itemId) || 0) + 1)
    enqueueBuyerWrite(itemId, write).then(({ idle, error: writeError }) => {
      const left = pending.get(itemId) - 1
      if (left > 0) pending.set(itemId, left)
      else pending.delete(itemId)
      if (writeError) setError(`Couldn't update who's splitting this item: ${loadErrorMessage(writeError)}`)
      if (idle) refreshItems()
    })
  }

  // Whoever stays keeps their share count (imported bills have uneven ones).
  function setBuyers(item, ids) {
    const before = item.item_shares.map((s) => s.member_id)
    const gone = before.filter((id) => !ids.includes(id))
    const added = ids.filter((id) => !before.includes(id)).map((id) => ({ member_id: id, shares: 1 }))
    if (!gone.length && !added.length) return
    setItemShares(item.id, (shares) => [
      ...shares.filter((s) => !gone.includes(s.member_id)),
      ...added.filter((a) => !shares.some((s) => s.member_id === a.member_id)),
    ])
    queueBuyerWrite(item.id, async () => {
      if (gone.length) {
        const { error: deleteError } = await supabase.from('item_shares').delete().eq('item_id', item.id).in('member_id', gone)
        if (deleteError) throw deleteError
      }
      if (added.length) {
        const { error: insertError } = await supabase.from('item_shares').upsert(
          added.map((a) => ({ ...a, item_id: item.id })),
          { onConflict: 'item_id,member_id', ignoreDuplicates: true }
        )
        if (insertError) throw insertError
      }
    })
  }

  // Optimistic: the row disappears on the first tap, so a slow server never
  // looks like "delete didn't work" and invites a second tap (both swipe and
  // the sheet's "Remove item" land here). Repeat taps for a row already being
  // deleted are ignored; on failure the row is put back in its original spot.
  async function deleteItem(itemId) {
    if (deletingIdsRef.current.has(itemId)) return
    const removed = items.find((it) => it.id === itemId)
    deletingIdsRef.current.add(itemId)
    setItems((current) => current.filter((it) => it.id !== itemId))
    setError(null)

    const { error: deleteError } = await supabase.from('items').delete().eq('id', itemId)
    if (deleteError) {
      deletingIdsRef.current.delete(itemId)
      if (removed) {
        setItems((current) =>
          current.some((it) => it.id === itemId)
            ? current
            : [...current, removed].sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
        )
      }
      setError(`Couldn't remove that item: ${loadErrorMessage(deleteError)}`)
      return
    }
    refreshItems()
  }

  // Names a person decided on, for the next scan. They're kept by shop, which
  // isn't known until the bill has loaded (its items can be there first).
  function remember(named) {
    if (billTitle != null) saveRenames(groupId, billTitle, named)
  }

  // From the item's sheet: only what changed, in its own fields plus
  // `buyerIds`. Shown at once.
  async function updateItem(item, { buyerIds, ...patch }) {
    if (buyerIds) setBuyers(item, buyerIds)
    if (!Object.keys(patch).length) return
    setItems((current) => current.map((it) => (it.id === item.id ? { ...it, ...patch } : it)))
    const { data: changed, error: updateError } = await supabase.from('items').update(patch).eq('id', item.id).select('id')
    if (updateError) setError(updateError.message)
    // None changed: somebody removed the item meanwhile.
    else if (('name' in patch || 'name_suggested' in patch) && changed?.length) remember([{ ...item, ...patch }])
    refreshItems()
  }

  // Of a bill that's one amount.
  const setAmount = (item, amount) => updateItem(item, itemFieldPatch(item, 'total_price', amount))

  // Changes the names of several items at once, shown right away. `changes`:
  // [{ item, patch }]. One renamed or removed meanwhile is left alone. Resolves
  // to the changes that were saved.
  async function patchNames(changes) {
    const patches = new Map(changes.map(({ item, patch }) => [item.id, patch]))
    setItems((current) => current.map((it) => (patches.has(it.id) ? { ...it, ...patches.get(it.id) } : it)))
    const results = await Promise.all(
      changes.map(({ item, patch }) => supabase.from('items').update(patch).eq('id', item.id).eq('name', item.name).select('id'))
    )
    const failed = results.find((r) => r.error)
    if (failed) setError(`Couldn't save the names: ${loadErrorMessage(failed.error)}`)
    refreshItems()
    return changes.filter((_, i) => results[i].data?.length)
  }

  async function decideNames(chosen, patchFor) {
    const saved = await patchNames(chosen.map((item) => ({ item, patch: patchFor(item) })))
    if (saved.length) remember(saved.map(({ item, patch }) => ({ ...item, ...patch })))
  }
  const keepNames = (chosen) => decideNames(chosen, keptName)
  const putPrintedBack = (chosen) => decideNames(chosen, printedNameBack)
  // `suggestions`: [{ item, name }]
  const suggestNames = (suggestions) =>
    patchNames(suggestions.map(({ item, name }) => ({ item, patch: { name, name_suggested: true } })))

  return { addItem, addScannedItems, replaceWithOne, setBuyers, deleteItem, updateItem, setAmount, keepNames, putPrintedBack, suggestNames }
}
