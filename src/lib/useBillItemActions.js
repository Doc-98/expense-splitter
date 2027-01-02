import { itemFieldPatch, scannedItemFields } from './itemMath'
import { keptName, printedNameBack } from './itemNames'
import { saveRenames } from './itemRenames'
import { useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { loadErrorMessage } from './loadErrorMessage'
import { createOptimisticWrites } from './optimisticWrites'

// Whoever shares an item already stays as they are. While people are picking
// their own items, a new one is shared by all of them from the start.
const shareOut = (rows) => supabase.from('item_shares').upsert(rows, { onConflict: 'item_id,member_id', ignoreDuplicates: true })

// Every change the bill page makes to its items: adding one (by hand or a
// whole scanned receipt), editing it, who shares it, removing it, and
// putting one amount in place of all of them and back. Takes what useBillData
// returns plus who new items are split with (`defaultBuyerIds`), and the
// bill's own category, which scanned items fall back to.
export function useBillItemActions({
  groupId,
  billId,
  billTitle,
  items,
  setItems,
  refreshItems,
  setError,
  deletingIdsRef,
  itemWritesPendingRef,
  defaultBuyerIds,
  billCategoryId,
  categories,
}) {
  const [write] = useState(createOptimisticWrites)
  // Done once every change to an item so far is.
  const lastWritesRef = useRef(Promise.resolve())
  // Who shares an item, as last shown, while its changes are being saved: the
  // page may not have caught up with the last tap yet.
  const sharesRef = useRef(new Map())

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
      const { error: sharesError } = await shareOut(buyerIds.map((id) => ({ item_id: inserted.id, member_id: id, shares: 1 })))
      // The item itself exists either way: a failure here just leaves it
      // with nobody, fixable from its own sheet, not worth losing it over.
      if (sharesError) setError(sharesError.message)
    }
    return inserted
  }

  // `item`: its own fields, and `buyerIds`, whoever new ones default to
  // when left out. Resolves to whether it was added.
  async function addItem(item) {
    const inserted = (await makeWayForMore()) && (await insertItem({ buyerIds: defaultBuyerIds, ...item }))
    refreshItems()
    return Boolean(inserted)
  }

  // The one amount the bill's items were set aside for, if that's what it is.
  const standIn = items.length === 1 && items[0].set_aside?.length ? items[0] : null

  // Both all or nothing, in the database. Resolve to whether it worked.
  async function swap(fn, args) {
    await lastWritesRef.current
    const { error: swapError } = await supabase.rpc(fn, args)
    if (swapError) setError(loadErrorMessage(swapError))
    return !swapError
  }
  // One amount instead of everything listed, which is kept on it.
  async function setItemsAside(buyerIds) {
    const done = await swap('set_items_aside', { target_bill_id: billId, buyer_ids: buyerIds })
    refreshItems()
    return done
  }
  async function bringItemsBack() {
    const done = await swap('bring_items_back', { target_item_id: standIn.id })
    refreshItems()
    return done
  }
  // More items go with those set aside, not with the amount in their place.
  // Looked up rather than taken from the page: somebody else may have set
  // them aside a moment ago.
  async function makeWayForMore() {
    const { data, error: lookupError } = await supabase.from('items').select('id, set_aside').eq('bill_id', billId)
    if (lookupError) setError(loadErrorMessage(lookupError))
    for (const it of data || []) {
      if (it.set_aside?.length && !(await swap('bring_items_back', { target_item_id: it.id }))) return false
    }
    return !lookupError
  }

  // What was just added, when what it was to replace has to stay.
  async function takeBack(added) {
    const ids = added.map((it) => it.id)
    const { error: deleteError } = await supabase.from('items').delete().in('id', ids)
    if (deleteError) setError("That didn't work, and what was just added couldn't be taken off again. Check the items and the total.")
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

  // Resolves to whether they were added. With `replacing` it's all or
  // nothing: they take the place of those items (and of any set aside for
  // them), or the bill stays as it was.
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
    if (!replacing && !(await makeWayForMore())) {
      refreshItems()
      return false
    }

    const { data, error: insertError } = await supabase.from('items').insert(itemRows).select()
    if (insertError) {
      setError(insertError.message)
      refreshItems()
      return false
    }
    const inserted = data || []
    // Nothing goes for items that may not be there.
    if (replacing && !inserted.length) {
      setError("Couldn't tell whether the receipt's items were saved, so nothing was removed. Check the items and the total.")
      refreshItems()
      return false
    }

    if (defaultBuyerIds.length) {
      const shareRows = inserted.flatMap((item) =>
        defaultBuyerIds.map((id) => ({ item_id: item.id, member_id: id, shares: 1 }))
      )
      // The items themselves exist either way — a failure here just leaves
      // them unassigned, fixable from each one's sheet, not worth losing
      // the scanned items over.
      if (shareRows.length) {
        const { error: sharesError } = await shareOut(shareRows)
        if (sharesError) {
          setError(sharesError.message)
          if (replacing) {
            await takeBack(inserted)
            refreshItems()
            return false
          }
        }
      }
    }
    const added = !replacing || (await removeItems(replacing))
    if (!added) await takeBack(inserted)
    refreshItems()
    return added
  }

  // Changes to an item show at once, and each item's writes run one after
  // another (optimisticWrites.js): several quick taps must reach the server
  // in the order they were made. The items reload once an item's last queued
  // write is done, for what somebody else changed meanwhile.
  async function writeItem(item, { patch, send, problem }) {
    const pending = itemWritesPendingRef.current
    pending.set(item.id, (pending.get(item.id) || 0) + 1)
    const writing = write(item.id, {
      before: item,
      patch,
      show: (fields) => {
        if (fields.item_shares) sharesRef.current.set(item.id, fields.item_shares)
        setItems((current) => current.map((it) => (it.id === item.id ? { ...it, ...fields } : it)))
      },
      send,
    })
    lastWritesRef.current = Promise.all([lastWritesRef.current, writing])
    const { idle, error: writeError } = await writing
    const left = pending.get(item.id) - 1
    if (left > 0) pending.set(item.id, left)
    else pending.delete(item.id)
    if (writeError) setError(problem(writeError))
    if (!idle) return
    sharesRef.current.delete(item.id)
    refreshItems()
  }

  // Whoever stays keeps their share count (imported bills have uneven ones).
  function setBuyers(item, ids) {
    const before = item.item_shares.map((s) => s.member_id)
    const gone = before.filter((id) => !ids.includes(id))
    const added = ids.filter((id) => !before.includes(id)).map((id) => ({ member_id: id, shares: 1 }))
    if (!gone.length && !added.length) return
    const shown = sharesRef.current.get(item.id) ?? item.item_shares
    const joining = added.filter((a) => !shown.some((s) => s.member_id === a.member_id))
    const item_shares = [...shown.filter((s) => !gone.includes(s.member_id)), ...joining]
    writeItem(item, {
      patch: { item_shares },
      send: async () => {
        if (gone.length) {
          const { error: deleteError } = await supabase.from('item_shares').delete().eq('item_id', item.id).in('member_id', gone)
          if (deleteError) throw deleteError
        }
        if (added.length) {
          const { error: insertError } = await shareOut(added.map((a) => ({ ...a, item_id: item.id })))
          if (insertError) throw insertError
        }
      },
      problem: (writeError) => `Couldn't update who's splitting this item: ${loadErrorMessage(writeError)}`,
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
  // `buyerIds`.
  function updateItem(item, { buyerIds, ...patch }) {
    if (buyerIds) setBuyers(item, buyerIds)
    if (!Object.keys(patch).length) return
    writeItem(item, {
      patch,
      send: async () => {
        const { data: changed, error: updateError } = await supabase.from('items').update(patch).eq('id', item.id).select('id')
        if (updateError) throw updateError
        // None changed: somebody removed the item meanwhile.
        if (('name' in patch || 'name_suggested' in patch) && changed?.length) remember([{ ...item, ...patch }])
      },
      problem: (updateError) => updateError.message,
    })
  }

  // Of a bill that's one amount.
  const setAmount = (item, amount) => updateItem(item, itemFieldPatch(item, 'total_price', amount))

  // Changes the names of several items at once. `changes`: [{ item, patch }].
  // One renamed or removed meanwhile is left alone. Resolves to the changes
  // that were saved.
  async function patchNames(changes) {
    const saved = new Set()
    await Promise.all(
      changes.map((change) =>
        writeItem(change.item, {
          patch: change.patch,
          send: async () => {
            const { item, patch } = change
            const { data, error: updateError } = await supabase.from('items').update(patch).eq('id', item.id).eq('name', item.name).select('id')
            if (updateError) throw updateError
            if (data?.length) saved.add(change)
          },
          problem: (updateError) => `Couldn't save the names: ${loadErrorMessage(updateError)}`,
        })
      )
    )
    return changes.filter((change) => saved.has(change))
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

  return { addItem, addScannedItems, setItemsAside, bringItemsBack, setBuyers, deleteItem, updateItem, setAmount, keepNames, putPrintedBack, suggestNames }
}
