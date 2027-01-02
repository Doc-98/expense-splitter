import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { fetchAllGroupMembers } from './members'
import { fetchCategories } from './categories'
import { isNotFoundError } from './notFound'
import { loadErrorMessage } from './loadErrorMessage'
import { useCoalescedRunner } from './coalescedRunner'
import { createRealtimeRelevance } from './realtimeRelevance'
import { useResync, resyncOnRejoin } from './realtimeResync'
import { billViewCache } from './billViewCache'
import { groupViewCache } from './groupViewCache'
import { billTotal } from './billFilters'
import { useOnlineStatus } from './onlineStatus'

// Everything the bill page (BillView.jsx) shows that comes from the
// database, and keeping it current: the bill with its payers, the group's
// members and categories, and the bill's items, refreshed by realtime
// changes and after a dropped connection. A bill (or group) that's gone
// sends you back with a notice. Item edits (useBillItemActions.js) share
// deletingIdsRef and itemWritesPendingRef with the item loader here, and the
// bill's own (BillView.jsx) billWritesPendingRef with the bill loaders, so a
// reload never undoes an edit still on its way to the server.
export function useBillData({ groupId, billId }) {
  const navigate = useNavigate()
  const { isOnline } = useOnlineStatus()

  // Only ever needs the one flag — fetched once alongside the bill/members
  // below, never refetched, since a bill can't change which group it
  // belongs to.
  const [group, setGroup] = useState(null)
  const [bill, setBill] = useState(null)
  const [billPayers, setBillPayers] = useState([]) // the last CONFIRMED multi-payer split, [] if this bill has a single payer
  const [allMembers, setAllMembers] = useState([])
  const [categories, setCategories] = useState([])
  const [items, setItems] = useState([])
  // 'loading' until the first successful load — an empty `items` alone can't
  // tell "still loading" apart from "this bill really has no items".
  const [itemsStatus, setItemsStatus] = useState('loading')
  // What the group's list already said about a bill not opened before on
  // this device: { count, total } of its items, until they're here.
  const [expected, setExpected] = useState(null)
  // Whether `bill` is the bill itself yet. What the list knew can be out of
  // date, so it's shown but not to be edited, or kept as if it were loaded.
  const [confirmedKey, setConfirmedKey] = useState(null)
  const confirmed = confirmedKey === `${groupId}:${billId}`
  const confirmedKeyRef = useRef(null) // the same, for the loaders
  const confirm = useCallback((key) => {
    confirmedKeyRef.current = key
    setConfirmedKey(key)
  }, [])
  const [error, setError] = useState(null)
  // How often the items couldn't be loaded, for what waits for them.
  const [failedLoads, setFailedLoads] = useState(0)
  // Ids removed optimistically; a deleted UUID never legitimately comes back.
  const deletingIdsRef = useRef(new Set())
  // How many writes are still pending per item — see useBillItemActions'
  // writeItem.
  const itemWritesPendingRef = useRef(new Map())
  // The same for the bill itself, its payers included.
  const billWritesPendingRef = useRef(0)
  // Which realtime events concern this bill — see realtimeRelevance.js.
  const relevanceRef = useRef(createRealtimeRelevance())
  // The bill (and group) the async work in flight belongs to — null between
  // bills and after unmount. Every loader checks it after its await, so a
  // slow response for the bill you just left never lands on the next one.
  const activeKeyRef = useRef(null)
  // 'now' while it's being turned into a payment here: it goes, and nobody has
  // to be told that it was deleted. 'asked' when no answer came to that.
  const lettingGoRef = useRef(null)
  const isCurrent = useCallback((key) => activeKeyRef.current === key && lettingGoRef.current !== 'now', [])
  const leaveGone = useCallback(() => {
    const notice = lettingGoRef.current === 'asked' ? 'This bill is a payment now.' : 'This bill was deleted.'
    navigate(`/groups/${groupId}`, { state: { notice } })
  }, [groupId, navigate])
  // The bill the state above was last loaded for (survives the effect's
  // cleanup, unlike activeKeyRef).
  const loadedKeyRef = useRef(null)

  const loadItems = useCallback(async () => {
    const key = `${groupId}:${billId}`
    const { data, error: loadError } = await supabase
      .from('items')
      .select('*, item_shares(member_id, shares)')
      .eq('bill_id', billId)
      .order('created_at', { ascending: true })
    if (!isCurrent(key)) return
    if (loadError) {
      // Leaves the currently-shown items alone rather than blanking the
      // whole receipt to "no items yet" on a transient network failure —
      // this runs after nearly every mutation on this page, so that would
      // otherwise be an easy way to make a real receipt look empty.
      setError(loadErrorMessage(loadError))
      setItemsStatus((status) => (status === 'ready' ? 'ready' : 'error'))
      setFailedLoads((n) => n + 1)
      return
    }
    // A load that started before an optimistic delete landed would otherwise
    // put the just-removed row back on screen. Likewise, an item with writes
    // still queued stays as it's shown — the server is mid-way through
    // catching up (see writeItem, which reloads once they're done).
    setItems((current) =>
      (data || [])
        .filter((it) => !deletingIdsRef.current.has(it.id))
        .map((it) => (itemWritesPendingRef.current.has(it.id) && current.find((c) => c.id === it.id)) || it)
    )
    setItemsStatus('ready')
    relevanceRef.current.learn([{ id: billId, items: data || [] }])
  }, [groupId, billId, isCurrent])

  // Not over changes still being saved: the bill reloads once they're done.
  const showBill = useCallback((loaded) => {
    if (billWritesPendingRef.current) return
    setBill(loaded)
    setBillPayers(loaded?.bill_payers || [])
  }, [])

  const loadWholeBill = useCallback(async () => {
    const key = `${groupId}:${billId}`
    setError(null)
    try {
      // Run in parallel and land in one setState pass, rather than four
      // sequential awaits each committing its own render — the "paid by"/
      // "split with" rows only ever show once `group` is known (never for
      // the split second beforehand where its absence would otherwise
      // read as "not personal, go ahead and show them"), but a fetch that
      // lagged behind the others still meant those rows flashed visible
      // then vanished the instant it caught up. Fetching everything
      // together removes that lag rather than just papering over it.
      // fetchAllGroupMembers/fetchCategories already throw on failure
      // (see lib/members.js, lib/categories.js) — the try/catch below is
      // what actually catches that, rather than leaving an unhandled
      // rejection that silently aborts this effect with the page stuck
      // showing nothing and no error.
      const [billResult, allMembersData, categoriesData, groupResult] = await Promise.all([
        supabase.from('bills').select('*, bill_payers(member_id, amount)').eq('id', billId).single(),
        fetchAllGroupMembers(groupId),
        fetchCategories(groupId),
        supabase.from('groups').select('is_personal').eq('id', groupId).single(),
      ])
      if (!isCurrent(key)) return
      // A bill (or, far more rarely, the group itself) that's already
      // gone by the time this page loads — a stale link, a delete that
      // landed just before this one opened it, someone else in the group
      // deleting it — used to surface PostgREST's own raw "JSON object
      // requested, multiple (or no) rows returned" wording here instead
      // of anything a person could make sense of. Bounce back instead,
      // same as the realtime path in loadBill below.
      if (isNotFoundError(billResult.error)) {
        leaveGone()
        return
      }
      if (isNotFoundError(groupResult.error)) {
        navigate('/', { state: { notice: 'This group is no longer available.' } })
        return
      }
      if (billResult.error) throw billResult.error
      if (groupResult.error) throw groupResult.error
      showBill(billResult.data)
      setAllMembers(allMembersData)
      setCategories(categoriesData)
      setGroup(groupResult.data)
      confirm(key)
    } catch (err) {
      if (isCurrent(key)) setError(loadErrorMessage(err))
    }
  }, [groupId, billId, navigate, isCurrent, confirm, showBill, leaveGone])

  const loadBill = useCallback(async () => {
    // For realtime updates, and after the bill's own writes. What's being typed lives in
    // its own field (BillView, BillTiles), so a reload never clobbers it.
    const key = `${groupId}:${billId}`
    // Nothing whole to update yet: the first load is still on its way, or
    // failed. The bill alone, without its group and members, isn't enough
    // to be edited.
    if (confirmedKeyRef.current !== key) return loadWholeBill()
    const { data: billData, error: loadError } = await supabase
      .from('bills')
      .select('*, bill_payers(member_id, amount)')
      .eq('id', billId)
      .single()
    if (!isCurrent(key)) return
    if (loadError) {
      // This fires from the bills-table realtime subscription below, so a
      // 0-row result specifically means the bill was just deleted — by you
      // in another tab, or by someone else in the group — while this page
      // was still open on it. Bouncing back to the group rather than
      // leaving this page sitting on a bill that no longer exists (its
      // note/payer fields still editable, an item list that'll only ever
      // come back empty).
      if (isNotFoundError(loadError)) {
        leaveGone()
        return
      }
      setError(loadErrorMessage(loadError))
      return
    }
    showBill(billData)
  }, [billId, groupId, isCurrent, loadWholeBill, showBill, leaveGone])

  // See coalescedRunner.js — realtime handlers schedule(), this page's own
  // writes call refreshItems() and refreshBill().
  // One pair of runners per bill (see useCoalescedRunner's resetKey), so a
  // load still in flight for the previous bill can't hold this one's up.
  const runnerKey = `${groupId}:${billId}`
  const itemsRunner = useCoalescedRunner(loadItems, undefined, runnerKey)
  const billRunner = useCoalescedRunner(loadBill, undefined, runnerKey)
  const refreshItems = itemsRunner.now
  const refreshBill = billRunner.now

  // Catches whatever realtime didn't deliver — see realtimeResync.js.
  const resyncBill = useCallback(() => {
    if (!isOnline) return
    itemsRunner.schedule()
    billRunner.schedule()
  }, [isOnline, itemsRunner, billRunner])
  useResync(resyncBill)

  // Mirror visited bill snapshots to billViewCache (and IndexedDB via lruCache)
  // so reopening a visited bill offline shows all its items and splits.
  const [stateKey, setStateKey] = useState(null)
  useEffect(() => {
    const key = `${groupId}:${billId}`
    if (!isOnline || !confirmed || !bill || !group || itemsStatus !== 'ready') return
    if (stateKey !== key || bill.id !== billId) return
    billViewCache.set(key, {
      group,
      bill,
      billPayers,
      allMembers,
      categories,
      items,
    })
  }, [isOnline, confirmed, groupId, billId, stateKey, group, bill, billPayers, allMembers, categories, items, itemsStatus])

  useEffect(() => {
    const key = `${groupId}:${billId}`
    activeKeyRef.current = key
    setStateKey(key)
    const cached = billViewCache.get(key)
    confirm(cached ? key : null)
    if (cached) {
      setGroup(cached.group)
      setBill(cached.bill)
      setBillPayers(cached.billPayers || [])
      setAllMembers(cached.allMembers || [])
      setCategories(cached.categories || [])
      setItems(cached.items || [])
      setItemsStatus('ready')
      setError(null)
      relevanceRef.current.learn([{ id: billId, items: cached.items || [] }])
    } else if (loadedKeyRef.current !== null && loadedKeyRef.current !== key) {
      setBill(null)
      setBillPayers([])
      setItems([])
      setItemsStatus('loading')
      // A different group too: its members and categories don't belong
      // here either (and `group` decides whether payer rows show at all).
      if (!loadedKeyRef.current.startsWith(`${groupId}:`)) {
        setGroup(null)
        setAllMembers([])
        setCategories([])
      }
    }
    if (loadedKeyRef.current !== key) lettingGoRef.current = null
    loadedKeyRef.current = key

    // Not opened before on this device, but the list it was tapped in has
    // everything except its items' names: start from that.
    const list = !cached && isOnline ? groupViewCache.get(groupId) : null
    const listed = list?.bills?.find((b) => b.id === billId)
    if (listed) {
      setGroup(list.group)
      setBill(listed)
      setBillPayers(listed.bill_payers || [])
      setAllMembers(list.allMembers || [])
      setCategories(list.categories || [])
      setError(null)
    }
    setExpected(listed ? { items: (listed.items ?? []).map((it, i) => ({ item_shares: [], ...it, id: i })), total: billTotal(listed) } : null)

    if (!isOnline) {
      if (!cached) {
        setError("You're offline and this bill isn't saved on this device yet. Reconnect to load it.")
        setItemsStatus('error')
      }
      return () => {
        activeKeyRef.current = null
      }
    }

    loadWholeBill()
    itemsRunner.now()

    // `filter` narrows each subscription to *this* bill specifically —
    // without it, any change to any bill in any group you're a member of
    // (RLS already limits it to those, but not to the one bill you're
    // actually looking at) triggers a refetch here. Only possible where
    // the table says which bill it is: bills, items and bill_payers all do.
    // item_shares doesn't (it only carries item_id, one join step further
    // from bill_id), and Realtime's filter can't express a join — that one
    // stays unfiltered at the source, and relevance.isRelevant() drops the
    // share changes that belong to other bills instead. A rejoin after a
    // dropped connection triggers a full resync.
    const relevance = createRealtimeRelevance()
    relevanceRef.current = relevance
    const onItemChange = (table) => (payload) => {
      if (relevance.isRelevant(table, payload)) itemsRunner.schedule()
    }
    const billFilter = `bill_id=eq.${billId}`
    const channel = supabase
      .channel(`bill-${billId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bills', filter: `id=eq.${billId}` }, (payload) => {
        // The filter doesn't hold for deletes: those come for any bill.
        if (payload.eventType !== 'DELETE' || payload.old?.id === billId) billRunner.schedule()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'items', filter: billFilter }, onItemChange('items'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'item_shares' }, onItemChange('item_shares'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bill_payers', filter: billFilter }, () =>
        billRunner.schedule()
      )
      .subscribe(resyncOnRejoin(resyncBill))

    return () => {
      activeKeyRef.current = null
      supabase.removeChannel(channel)
    }
  }, [billId, groupId, isOnline, itemsRunner, billRunner, resyncBill, confirm, loadWholeBill])

  return {
    group,
    bill,
    setBill,
    confirmed,
    billPayers,
    setBillPayers,
    allMembers,
    setAllMembers,
    categories,
    items,
    setItems,
    failedLoads,
    itemsStatus,
    expected,
    error,
    setError,
    refreshItems,
    refreshBill,
    deletingIdsRef,
    itemWritesPendingRef,
    billWritesPendingRef,
    lettingGoRef,
  }
}
