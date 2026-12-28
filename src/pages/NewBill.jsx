import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { CurrencyOverride } from '../context/CurrencyProvider'
import { parseAmount, AMOUNT_INPUT_PATTERN } from '../lib/parseNumber'
import { applyDateInputValue, toDateInputValue } from '../lib/billDate'
import { categoryFromLastTime } from '../lib/categoryFromLastTime'
import { keptName, printedNameBack, renamesFor, withGroupNames } from '../lib/itemNames'
import { saveRenames } from '../lib/itemRenames'
import { editItem, itemsFromScan, itemsTotal, makeItem, removeNewBill, saveNewBill } from '../lib/newBill'
import {
  clearHandoff,
  clearUnfinished,
  holdHandoff,
  keepUnfinished,
  peekHandoff,
  peekUnfinished,
} from '../lib/newBillHandoff'
import { useFileDrop } from '../lib/fileDrop'
import { enqueueBillDraft } from '../lib/offlineOutbox'
import { getCachedGroupCurrency } from '../lib/groupCurrencyCache'
import { getGroupViewPreferences } from '../lib/groupViewPreferences'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { recordGroupVisit } from '../lib/recentGroups'
import { MAX_RECEIPTS, joinProblems, pickReceiptFiles } from '../lib/receiptFile'
import {
  addToQueue,
  clearQueue,
  failSaving,
  getQueue,
  keepDraft,
  keepQueueGroup,
  openReceipt,
  setCarry,
  settleReceipt,
  startQueue,
  startSaving,
  useReceiptQueue,
} from '../lib/receiptQueue'
import { generateUuid } from '../lib/uuid'
import { useConfirm } from '../lib/useConfirm'
import { useGroupRenames } from '../lib/useGroupRenames'
import { useNewBillGroup } from '../lib/useNewBillGroup'
import { useOnlineStatus } from '../lib/onlineStatus'
import { COMPUTER_QUERY, SPLIT_MEDIA_QUERY, useMediaQuery } from '../lib/useMediaQuery'
import { useQueuedReceipt } from '../lib/useQueuedReceipt'
import { makeReceipt, useReceiptScan } from '../lib/useReceiptScan'
import { useSafeBack } from '../lib/useSafeBack'
import { announceAddedBill, cameFromList } from '../lib/addedBill'
import { useReturnWithNotice } from '../lib/pageTrail'
import { usePageArrived } from '../lib/usePageArrived'
import { centreOf, useInk } from '../context/InkContext'
import { receiptMismatches } from '../lib/receiptTotal'
import { useSwipeToDelete } from '../lib/useSwipeToDelete'
import AddItemForm from '../components/AddItemForm'
import AddReceiptButton from '../components/AddReceiptButton'
import ConfirmSheet from '../components/ConfirmSheet'
import FoundSoFar from '../components/FoundSoFar'
import GroupPickerSheet from '../components/GroupPickerSheet'
import ItemNames from '../components/ItemNames'
import ItemRow from '../components/ItemRow'
import NewBillDetails from '../components/NewBillDetails'
import PhotoSources from '../components/PhotoSources'
import QueueDone from '../components/QueueDone'
import QueueStrip from '../components/QueueStrip'
import ReceiptModeChoice from '../components/ReceiptModeChoice'
import ReceiptPhoto from '../components/ReceiptPhoto'
import ReceiptStrip from '../components/ReceiptStrip'
import ReceiptTotalCheck from '../components/ReceiptTotalCheck'
import ReceiptSwap from '../components/ReceiptSwap'
import ScanServicePicker from '../components/ScanServicePicker'
import { CheckIcon, ChevronIcon, CloseIcon, GroupsNavIcon, PlusIcon } from '../components/icons'

// Adding a bill, on one page: group, receipt, name, amount or items, and
// details. Opened by the floating buttons (FloatingBillButtons.jsx), at
// /bills/new from the main page and /groups/:groupId/bills/new from a
// group, where that group is already chosen but can still be changed.
//
// Nothing is written until Save: everything lives in this page's state, so
// closing it leaves nothing behind. Leaving some other way (the phone's
// Back) keeps it in memory for the next time. Money shows in the chosen group's
// currency, which isn't always the one in the URL.
//
// Several receipts can become a bill each: then the page goes through them
// one at a time (lib/receiptQueue.js), starting over for every receipt with
// what's already filled in on it.
export default function NewBill() {
  usePageArrived()
  const { user } = useAuth()
  const location = useLocation()
  const [round, setRound] = useState(0)
  const inMemory = useReceiptQueue()
  // One that was finished is only shown when coming back from its bills.
  const [oldQueueId] = useState(() => {
    const old = getQueue()
    return old && !old.currentId && !location.state?.queue ? old.id : null
  })
  const queue =
    inMemory?.id !== oldQueueId && inMemory?.path === location.pathname && inMemory.userId === user.id ? inMemory : null

  // Receipts left from an earlier visit; any just added go behind them.
  const [arrival, setArrival] = useState(() => {
    if (!queue) return {}
    const carried = peekHandoff(location.state?.handoff)
    const cameBack = location.state?.queue || peekHandoff(location.key)
    const open = queue.receipts.filter((r) => !r.outcome).length
    const joining = pickReceiptFiles(carried?.files || [], { check: false, room: Math.max(0, MAX_RECEIPTS - open) })
    return {
      receiptId: queue.currentId,
      resumed: !cameBack,
      files: joining.files,
      fileProblem: joinProblems(carried?.fileProblem, joining.problem),
    }
  })
  // Said once, on the receipt this visit started with.
  if (arrival.receiptId && queue?.currentId !== arrival.receiptId) setArrival({})
  const [hadQueue] = useState(Boolean(queue))
  useEffect(() => {
    if (oldQueueId && getQueue()?.id === oldQueueId) clearQueue()
    if (!hadQueue) return
    const handedOver = peekHandoff(location.state?.handoff)?.files
    clearHandoff()
    if (handedOver && arrival.files?.length) addToQueue(arrival.files)
  }, [hadQueue, oldQueueId, location.state?.handoff, arrival.files])

  if (queue && !queue.currentId) return <QueueDone queue={queue} />
  const receipt = queue?.receipts.find((r) => r.id === queue.currentId)
  return (
    <NewBillStart
      key={receipt?.id ?? round}
      queue={queue}
      receipt={receipt}
      arrival={arrival}
      onStartOver={() => setRound((n) => n + 1)}
    />
  )
}

function NewBillStart({ queue, receipt, arrival, onStartOver }) {
  const { user } = useAuth()
  const { groupId: routeGroupId } = useParams()
  const location = useLocation()
  // What was carried here: receipts from the floating button, or everything
  // filled in before a trip to Scan settings (see newBillHandoff.js).
  const [start] = useState(() => {
    if (receipt) return { ...queue.carry, ...receipt.draft, ...(arrival.receiptId === receipt.id && arrival) }
    const carried = peekHandoff(location.state?.handoff) || peekHandoff(location.key)
    const unfinished = peekUnfinished(location.pathname, user.id)
    if (carried?.items) return carried
    // Receipts on their own join the unfinished bill instead of wiping it.
    const joined = pickReceiptFiles(carried?.files || [], { check: false, room: MAX_RECEIPTS - (unfinished?.receipts.length || 0) })
    return {
      ...unfinished,
      resumed: Boolean(unfinished),
      receipts: [...(unfinished?.receipts || []), ...joined.files.map(makeReceipt)],
      ...(joined.files.length && { phase: 'choose' }),
      fileProblem: joinProblems(carried?.fileProblem, joined.problem),
    }
  })
  const inQueue = Boolean(receipt)
  useEffect(() => {
    if (inQueue) return
    clearHandoff()
    if (peekUnfinished(location.pathname, user.id)) clearUnfinished()
  }, [inQueue, location.pathname, user.id])
  const [groupId, setGroupId] = useState(start.groupId || routeGroupId || null)
  const groupData = useNewBillGroup(groupId)
  const currency = groupId ? groupData.group?.currency_code || getCachedGroupCurrency(groupId) : null

  return (
    <CurrencyOverride code={currency}>
      <NewBillPage
        start={start}
        queue={queue}
        queued={receipt}
        groupId={groupId}
        setGroupId={setGroupId}
        groupData={groupData}
        onStartOver={onStartOver}
      />
    </CurrencyOverride>
  )
}

function NewBillPage({ start, queue, queued, groupId, setGroupId, groupData, onStartOver }) {
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const { format, code: currencyCode } = useCurrency()
  const navigate = useNavigate()
  const location = useLocation()
  const { groupId: routeGroupId } = useParams()
  const leave = useSafeBack(routeGroupId ? `/groups/${routeGroupId}` : '/')
  const { spill } = useInk()
  const returnWithNotice = useReturnWithNotice()
  const beside = useMediaQuery(SPLIT_MEDIA_QUERY)
  const saveRef = useRef(null)
  const { confirm, sheetProps: confirmSheet } = useConfirm()
  const { bind: bindSwipe } = useSwipeToDelete()
  const { avatarSize } = getGroupViewPreferences()

  const [name, setName] = useState(start.name || '')
  const [amountText, setAmountText] = useState(start.amountText || '')
  const [ownItems, setItems] = useState(start.items || [])
  const [itemizing, setItemizing] = useState(start.itemizing || false)
  const [itemPending, setItemPending] = useState(false)
  // null for these means "the usual": paid by you, split with everyone.
  const [paidByChoice, setPaidByChoice] = useState(start.paidByChoice || null)
  const [buyersChoice, setBuyersChoice] = useState(start.buyersChoice || null)
  // undefined until picked: then it's the one the last bill of this name had.
  const [categoryChoice, setCategoryChoice] = useState(start.categoryChoice)
  const [date, setDate] = useState(() => start.date || toDateInputValue(new Date()))
  const [note, setNote] = useState(start.note || '')
  const [pickingGroup, setPickingGroup] = useState(false)
  const [savingHere, setSaving] = useState(false)
  // Or by this page as it was before leaving and coming back.
  const saving = savingHere || Boolean(queued?.saving)
  const [ownError, setError] = useState(null)
  const error = ownError || (!saving && queued?.saveError)
  // One id for as long as the bill is being made, so trying again can't
  // save it twice (see saveNewBill). `tried`: a save was sent, so part of
  // the bill may already be there.
  const billIdRef = useRef(start.billId || null)
  const [tried, setTried] = useState(start.tried || false)

  const { group, members, categories, bills } = groupData
  const suggestedCategoryId = useMemo(() => categoryFromLastTime(name, bills, categories), [name, bills, categories])
  const categoryId = categoryChoice === undefined ? suggestedCategoryId : categoryChoice
  const activeMembers = members.filter((m) => m.active)
  const me = activeMembers.find((m) => m.userId === user.id)
  const paidBy = paidByChoice || me?.id || null
  const buyerIds = buyersChoice || activeMembers.map((m) => m.id)

  // Scanning again replaces what the last scan of that receipt found, and
  // anything from a receipt no longer here, but not items typed in.
  function addScanned(parsed, receiptId) {
    const others = receipt.receipts.filter((r) => r.id !== receiptId).map((r) => r.id)
    setItems((current) => [
      ...current.filter((it) => !it.scanned || others.includes(it.receiptId)),
      ...itemsFromScan(parsed, categories, categoryId).map((it) => ({ ...it, receiptId })),
    ])
  }
  const ownScan = useReceiptScan({ initial: start, groupId, categories, title: name, onItems: addScanned })
  const queuedScan = useQueuedReceipt({
    receipt: queued,
    ready: !groupId || Boolean(group) || Boolean(groupData.error),
    onItems: addScanned,
  })
  // The one receipt of the queue this page is on, or all those of this bill.
  const receipt = queuedScan || ownScan
  // By the names of the group and shop chosen now, not those at the scan.
  const renameRows = useGroupRenames(groupId, receipt.receipts.length > 0)
  const items = useMemo(
    () => (renameRows ? withGroupNames(ownItems, renamesFor(renameRows, name)) : ownItems),
    [ownItems, renameRows, name]
  )
  const several = receipt.receipts.length > 1
  const [mode, setMode] = useState(start.mode || 'each')
  const [fileProblem, setFileProblem] = useState(start.fileProblem || null)
  // Items already read into this bill settle the question.
  const askMode = several && receipt.receipts.every((r) => r.count === null)
  const eachItsOwn = askMode && mode === 'each'
  const queueIds = queue?.receipts.map((r) => r.id)
  const leftToDo = queue?.receipts.filter((r) => !r.outcome).length
  useEffect(() => {
    if (queued && group) keepQueueGroup({ group, members, categories, bills })
  }, [queued, group, members, categories, bills])

  const reading = receipt.phase === 'reading'
  const pickingService = isOnline && (receipt.phase === 'choose' || receipt.phase === 'failed')

  const hasItems = items.length > 0
  const showItems = hasItems || itemizing
  const amount = amountText.trim() ? parseAmount(amountText) : 0
  const amountValid = Number.isFinite(amount)
  const total = showItems ? itemsTotal(items) : amountValid ? Math.round(amount * 100) / 100 : 0

  // Straight to the name when there's nothing else to do first.
  const nameRef = useRef(null)
  const itemNameRef = useRef(null)
  const focusNameRef = useRef(Boolean(groupId) && !queued && !start.receipts?.length && !location.state?.scan)
  useEffect(() => {
    if (focusNameRef.current) nameRef.current?.focus()
  }, [])
  // The next receipt starts at its top, not where Save was pressed.
  const headingRef = useRef(null)
  const inQueue = Boolean(queued)
  useEffect(() => {
    if (!inQueue) return
    headingRef.current.focus({ preventScroll: true })
    headingRef.current.scrollIntoView?.({ block: 'end' })
  }, [inQueue])

  // Removing a picture takes its button away: on to the next one's.
  const sectionRef = useRef(null)
  const removedAtRef = useRef(null)
  const receiptCount = receipt.receipts.length
  useEffect(() => {
    const at = removedAtRef.current
    removedAtRef.current = null
    if (at === null) return
    const crosses = [...sectionRef.current.querySelectorAll('.strip-remove')]
    const next = crosses[Math.min(at, crosses.length - 1)] || sectionRef.current.querySelector('button')
    next?.focus()
  }, [receiptCount])

  function pickGroup(id) {
    setPickingGroup(false)
    if (id === groupId) return
    // Payer, split, categories and names belong to the group they came from.
    setGroupId(id)
    setPaidByChoice(null)
    setBuyersChoice(null)
    setCategoryChoice(undefined)
    setItems((current) => withGroupNames(current, new Map()).map((it) => ({ ...it, category_id: null, buyerIds: null })))
  }

  const filledIn = {
    groupId,
    name,
    amountText,
    items,
    itemizing,
    paidByChoice,
    buyersChoice,
    categoryChoice,
    date,
    note,
    ...(queued
      ? { appliedRun: queuedScan.appliedRun }
      : {
          receipts: receipt.receipts,
          phase: receipt.phase === 'done' || receipt.phase === 'skipped' ? receipt.phase : 'choose',
          foundBy: receipt.foundBy,
          serviceId: receipt.service?.id,
          mode,
        }),
    billId: billIdRef.current,
    tried,
  }
  const started = Boolean(name.trim() || amountText.trim() || note.trim() || hasItems || receipt.receipts.length)

  // What the next receipts start with, unless they have their own already.
  const carry = { groupId, paidByChoice, buyersChoice }

  async function startOneByOne() {
    // Those of another group's new bill page, say.
    const other = getQueue()
    setError(null)
    if (other?.receipts.some((r) => r.saving)) {
      setError('An earlier bill is still being saved. Try again in a moment.')
      return
    }
    if (other?.currentId) {
      const left = other.receipts.filter((r) => !r.outcome).length
      const ok = await confirm({
        title: 'Stop the earlier receipts?',
        body: `You still have ${left} ${left === 1 ? 'receipt' : 'receipts'} left from before. Starting these means ${left === 1 ? "it won't" : "they won't"} be added.`,
        confirmLabel: 'Start these',
        cancelLabel: 'Not now',
      })
      if (!ok) return
      takeBackTried(other)
    }
    settledRef.current = true
    startQueue({
      group: { group, members, categories, bills },
      path: location.pathname,
      userId: user.id,
      receipts: receipt.receipts,
      serviceId: receipt.service.id,
      carry,
      draft: { ...filledIn, receipts: undefined, phase: undefined },
    })
  }

  // Another receipt of the queue, with this one kept as it is.
  function openOther(other) {
    if (saving) return
    if (itemPending) {
      setError("Add the item you're typing, or clear it, before opening another receipt.")
      return
    }
    settledRef.current = true
    keepDraft(queued.id, filledIn)
    setCarry(carry)
    if (other.outcome === 'saved') {
      navigate(`/groups/${other.bill.groupId}/bills/${other.bill.id}`, { replace: true })
    } else {
      openReceipt(other.id)
    }
  }

  function skipReceipt() {
    if (saving) return
    if (itemPending) {
      setError("Add the item you're typing, or clear it, before skipping this receipt.")
      return
    }
    if (tried && !isOnline) {
      setError("You're offline and part of this bill may already be saved. Reconnect to skip it.")
      return
    }
    settledRef.current = true
    keepDraft(queued.id, filledIn)
    setCarry(carry)
    if (tried) removeNewBill(supabase, billIdRef.current).catch(() => {})
    settleReceipt(queued.id, 'skipped')
  }

  // Best effort, for receipts whose save failed partway.
  function takeBackTried({ receipts }) {
    if (!isOnline) return
    for (const r of receipts) {
      if (r.id !== queued?.id && !r.outcome && !r.saving && r.draft?.tried) removeNewBill(supabase, r.draft.billId).catch(() => {})
    }
  }

  async function stopQueue() {
    if (saving) return
    if (queue.receipts.some((r) => r.saving)) {
      setError('Another of these bills is still being saved. Try again in a moment.')
      return
    }
    const saved = queue.receipts.filter((r) => r.outcome === 'saved').length
    const kept =
      saved === 0 ? 'Nothing has been saved yet.' : saved === 1 ? 'Your saved bill stays.' : `Your ${saved} saved bills stay.`
    const lost = leftToDo === 1 ? "The receipt left won't be added." : `The ${leftToDo} receipts left won't be added.`
    const unsure =
      !isOnline && (tried || queue.receipts.some((r) => !r.outcome && r.draft?.tried))
        ? " You're offline and part of a bill may already be saved. If it shows up in the group later, delete it there."
        : ''
    if (!(await confirm({ title: 'Stop here?', body: `${unsure && !saved ? '' : `${kept} `}${lost}${unsure}`, confirmLabel: 'Stop', cancelLabel: 'Keep going' }))) return false
    discard()
    takeBackTried(queue)
    return true
  }

  // Scan settings is another page: keep everything for the way back.
  function setUpService(serviceId) {
    holdHandoff(location.key, { ...filledIn, phase: 'choose', serviceId })
    if (queued) keepDraft(queued.id, { ...filledIn, serviceId })
    settledRef.current = true
    navigate('/scan-settings')
  }

  // Leaving any other way than Save or Discard keeps what was filled in.
  // Leaving during a save doesn't, unless that save turns out to fail.
  const settledRef = useRef(false)
  const stoppedRef = useRef(false)
  const savingRef = useRef(false)
  const openRef = useRef(true)
  const keepRef = useRef(null)
  useEffect(() => {
    keepRef.current = () => {
      if (queued) {
        keepDraft(queued.id, filledIn)
        setCarry(carry)
      } else if (started) keepUnfinished(location.pathname, user.id, filledIn)
    }
  })
  useEffect(() => {
    openRef.current = true
    return () => {
      openRef.current = false
      if (stoppedRef.current) clearQueue()
      else if (!settledRef.current && !savingRef.current) keepRef.current()
    }
  }, [])

  function updateItem(id, update) {
    setItems((current) => current.map((it) => (it.id === id ? update(it) : it)))
  }
  // Names a person kept or put back (see ItemNames), for some of the items.
  function decideNames(chosen, patchFor) {
    const ids = new Set(chosen.map((it) => it.id))
    setItems((current) => current.map((it) => (ids.has(it.id) ? { ...it, ...patchFor(it), named: true } : it)))
  }
  const keepNames = (chosen) => decideNames(chosen, keptName)
  const putPrintedBack = (chosen) => decideNames(chosen, printedNameBack)
  function suggestNames(suggestions) {
    const names = new Map(suggestions.map(({ item, name: better }) => [item.id, better]))
    setItems((current) => current.map((it) => (names.has(it.id) ? { ...it, name: names.get(it.id), name_suggested: true } : it)))
  }
  function toggle(ids, id) {
    return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
  }

  // Going from one amount to items keeps the amount, as the first item.
  function startItems() {
    if (amountValid && amount) {
      setItems([makeItem({ name: name.trim() || 'Item', unit_price: total, quantity: 1, total_price: total })])
      setAmountText('')
    }
    setItemizing(true)
  }

  function addItem(itemName, unitPrice, quantity) {
    const item = makeItem({ name: itemName, unit_price: unitPrice, quantity, total_price: 0 })
    setItems((current) => [...current, editItem(item, 'unit_price', unitPrice)])
    return true
  }

  async function close() {
    if (saving) return
    if (queued) {
      if (!(await stopQueue())) return
      // Forgotten once the page is gone, so no empty form shows on the way.
      stoppedRef.current = true
      leave()
      return
    }
    const body = !tried
      ? 'Nothing has been saved yet.'
      : isOnline
        ? 'Anything already saved of it is removed too.'
        : "You're offline and part of it may already be saved. If it shows up in the group later, delete it there."
    if ((started || itemPending) && !(await confirm({ title: 'Discard this bill?', body, confirmLabel: 'Discard' }))) return
    discard()
    leave()
  }

  function discard() {
    settledRef.current = true
    // Best effort: what the last failed save couldn't take back itself.
    if (tried && isOnline) removeNewBill(supabase, billIdRef.current).catch(() => {})
  }

  // Why Save can't be pressed yet, said next to it; null when it can.
  function blockedReason() {
    if (!groupId) return 'Choose a group to save this bill.'
    if (!me) {
      if (groupData.error) return "This group hasn't loaded."
      return isOnline ? 'Loading the group…' : "This group isn't saved on this device. Reconnect to add a bill to it."
    }
    // Offline nothing is being read, and an amount can still be saved.
    if (reading && !(queued && !isOnline)) return several ? 'You can save once the receipts are read.' : 'You can save once the receipt is read.'
    if (!name.trim()) return 'Give the bill a name to save it.'
    if (!showItems && !amountValid) return "That amount isn't a number."
    if (showItems && itemPending) return "Add the item you're typing, or clear it, to save."
    if (!isOnline && tried) return "You're offline. Reconnect to finish saving this bill."
    if (!isOnline && hasItems) return "You're offline. A bill with separate items can be saved once you're back."
    return null
  }
  const blocked = blockedReason()

  async function save() {
    if (blocked || saving || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setError(null)
    const title = name.trim()
    const now = new Date().toISOString()
    const createdAt = date === toDateInputValue(now) ? now : applyDateInputValue(now, date)

    if (isOnline) billIdRef.current ??= generateUuid()
    if (queued) startSaving(queued.id, { ...filledIn, billId: billIdRef.current, tried: isOnline || tried })

    if (!isOnline) {
      const result = await enqueueBillDraft({
        userId: user.id,
        groupId,
        title,
        amount: total,
        note,
        paidBy,
        categoryId,
        buyerIds,
        createdAt,
      })
      finish(result.ok ? null : result.error, null)
      return
    }

    const rows = showItems
      ? items
      : total
        ? [makeItem({ name: title, unit_price: total, quantity: 1, total_price: total })]
        : []
    const splitWithEveryone = buyerIds.length === activeMembers.length
    const result = await saveNewBill(
      supabase,
      {
        id: billIdRef.current,
        groupId,
        title,
        note: note.trim(),
        paidBy,
        categoryId,
        createdAt,
        createdBy: user.id,
        defaultBuyerIds: buyerIds.length && !splitWithEveryone ? buyerIds : null,
        items: rows.map((it) => ({ ...it, buyerIds: it.buyerIds || buyerIds })),
      },
      { retry: tried }
    )
    if (!result.error) saveRenames(groupId, title, rows.filter((it) => it.named))
    setTried(true)
    finish(result.error, billIdRef.current)
  }

  // `savedId`: null for a draft saved offline, which has no page yet.
  function finish(problem, savedId) {
    if (problem) {
      savingRef.current = false
      setSaving(false)
      setError(problem)
      if (queued) failSaving(queued.id, problem)
      else if (!openRef.current) {
        keepUnfinished(location.pathname, user.id, { ...filledIn, billId: billIdRef.current, tried: isOnline || tried })
      }
      return
    }
    settledRef.current = true
    recordGroupVisit(groupId)
    if (queued) {
      setCarry(carry)
      settleReceipt(queued.id, 'saved', { id: savedId, groupId, title: name.trim(), total, currency: currencyCode })
      return
    }
    // Gone back already while it was saving: stay where they are now.
    if (!openRef.current) return
    if (savedId) {
      const title = name.trim()
      spill({
        from: centreOf(saveRef.current),
        title,
        amount: format(total),
        // Gone back while the ink was spreading: stay where they are.
        onCovered: () => openRef.current && showSaved({ id: savedId, groupId, title, total }),
      })
    } else {
      spill({
        from: centreOf(saveRef.current),
        title: name.trim(),
        amount: format(total),
        caption: 'Saved offline',
        onCovered: () => openRef.current && returnWithNotice(`/groups/${groupId}`, 'Saved offline — will sync when you reconnect.'),
      })
    }
  }

  // The saved bill arrives in the group's list. On a wide screen the list is
  // right there, so the bill also opens beside it. Either way this page is
  // gone from the history, so Back never returns to the form.
  function showSaved(bill) {
    announceAddedBill(bill)
    if (beside) navigate(`/groups/${groupId}/bills/${bill.id}`, { replace: true })
    else if (cameFromList(groupId)) navigate(-1)
    else navigate(`/groups/${groupId}`, { replace: true })
  }

  const knownName = groupsListCache.get(GROUPS_LIST_CACHE_KEY)?.find((g) => g.id === groupId)?.name
  const groupName = !groupId ? 'Choose a group' : group?.name || knownName || 'Your group'

  // One file takes the place of the only receipt; several join it.
  function swapFiles(files, problem) {
    if (files.length === 1) receipt.replaceWith(files)
    else if (queued) setFileProblem(joinProblems(problem, 'Choose one receipt to replace this one.'))
    else receipt.add(files)
  }

  function removeReceipt(id) {
    removedAtRef.current = numberOf(id) - 1
    receipt.remove(id)
    setFileProblem(null)
    setItems((current) => current.filter((it) => it.receiptId !== id))
  }

  function startScan() {
    setFileProblem(null)
    if (eachItsOwn) startOneByOne()
    else receipt.scan()
  }

  const saveLabel = !queued ? 'Save bill' : leftToDo > 1 ? 'Save and next' : 'Save and finish'
  const only = receipt.receipts[0]
  const room = MAX_RECEIPTS - receipt.receipts.length
  const numberOf = (id) => receipt.receipts.findIndex((r) => r.id === id) + 1
  const toRead = several ? receipt.receipts.filter((r) => r.todo).length : 1
  const notRead = several && receipt.phase === 'done' ? receipt.receipts.filter((r) => r.count === null || r.error) : []
  const readingBy = queuedScan?.readBy || receipt.service?.name

  // Adding more also works once some are read: only the new ones are left to do.
  const canAdd = isOnline && !reading && !queued && room > 0

  const receiptSection = (
    <section ref={sectionRef} className="new-bill-receipt" aria-label="Receipt">
      {!only ? (
        isOnline ? (
          <PhotoSources onFiles={receipt.replaceWith} onProblem={setFileProblem} />
        ) : (
          <div className="photo-empty">
            <p>You're offline. Scanning a receipt needs a connection.</p>
          </div>
        )
      ) : (
        <>
          {several ? (
            <ReceiptsArea canDrop={canAdd && !saving} room={room} onFiles={receipt.add} onProblem={setFileProblem}>
              <ReceiptStrip
                entries={receipt.receipts.map((r, i) => ({
                  id: r.id,
                  file: r.file,
                  label: i + 1,
                  name: `Receipt ${i + 1}`,
                  done: r.count !== null && !r.todo,
                  current: r.id === receipt.readingId,
                  onRemove: pickingService ? () => removeReceipt(r.id) : undefined,
                }))}
              >
                {canAdd && (
                  <AddReceiptButton className="strip-add" room={room} onFiles={receipt.add} onProblem={setFileProblem}>
                    <span className="strip-picture">
                      <PlusIcon size={20} />
                    </span>
                    <span className="strip-label">Add</span>
                  </AddReceiptButton>
                )}
              </ReceiptStrip>
            </ReceiptsArea>
          ) : (
            <>
              <ReceiptSwap
                file={only.file}
                compact={receipt.phase === 'done' || inQueue}
                canDrop={isOnline && !reading && !saving}
                canChoose={pickingService}
                room={queued ? 1 : room}
                onFiles={swapFiles}
                onProblem={setFileProblem}
              />
              {canAdd && (
                <AddReceiptButton className="btn-link" room={room} onFiles={receipt.add} onProblem={setFileProblem}>
                  Add another receipt
                </AddReceiptButton>
              )}
            </>
          )}
          {reading && (
            <div className="scan-progress">
              <div className="scan-line">
                <span role="status">
                  {!isOnline
                    ? "You're offline. This is read once you're back."
                    : receipt.waiting
                      ? 'Waiting for the receipt before it…'
                      : `Reading ${several ? `receipt ${numberOf(receipt.readingId)} of ${receipt.receipts.length}` : 'the receipt'} with ${readingBy}…`}
                </span>
                <button type="button" className="btn-link" onClick={receipt.stop}>
                  Stop
                </button>
              </div>
              <span className={`scan-bar ${receipt.progress === null ? 'is-waiting' : ''}`} aria-hidden="true">
                <i style={receipt.progress === null ? undefined : { width: `${receipt.progress}%` }} />
              </span>
              <p className="muted">
                {receipt.soFar.length > 0 && `${receipt.soFar.length} item${receipt.soFar.length === 1 ? '' : 's'} so far. `}
                You can fill in the rest while it reads.
              </p>
            </div>
          )}
          {notRead.map((r) => (
            <div key={r.id} className={`scan-line ${r.error ? 'scan-bad' : ''}`}>
              <span role="status">
                Photo {numberOf(r.id)} {r.error ? "couldn't be read" : "hasn't been read"}
                {r.error && <span className="scan-why">{r.error}</span>}
              </span>
              {isOnline && (
                <button type="button" className="btn-link" aria-label={r.error ? `Try again, photo ${numberOf(r.id)}` : `Read it, photo ${numberOf(r.id)}`} onClick={() => receipt.readOne(r.id)}>
                  {r.error ? 'Try again' : 'Read it'}
                </button>
              )}
            </div>
          ))}
          {receipt.phase === 'done' && receipt.found && (
            <div className="scan-line scan-ok">
              <CheckIcon size={16} />
              <span role="status">
                {receipt.found.count} item{receipt.found.count === 1 ? '' : 's'} found with {receipt.found.name}
              </span>
              {isOnline && (
                <button type="button" className="btn-link" onClick={receipt.scanAgain}>
                  Scan again
                </button>
              )}
            </div>
          )}
          {receipt.phase === 'skipped' && isOnline && (
            <button type="button" className="btn-link" onClick={receipt.scanAgain}>
              {several ? 'Scan these receipts' : 'Scan this receipt'}
            </button>
          )}
          {!isOnline && !reading && receipt.phase !== 'done' && (
            <p className="muted">
              You're offline. {several ? 'These receipts' : 'This receipt'} can be scanned once you're back.
            </p>
          )}
        </>
      )}
      {fileProblem && !reading && (
        <p className="status-error" role="alert">
          {fileProblem}
        </p>
      )}
    </section>
  )

  const itemRow = (item) => (
    <ItemRow
      key={item.id}
      item={{ ...item, item_shares: (item.buyerIds || buyerIds).map((id) => ({ member_id: id, shares: 1 })) }}
      members={activeMembers}
      categories={categories}
      billCategoryId={categoryId}
      hideBuyers={!group || group.is_personal}
      onToggleBuyer={(id) => updateItem(item.id, (it) => ({ ...it, buyerIds: toggle(it.buyerIds || buyerIds, id) }))}
      onOnlyBuyer={(id) => updateItem(item.id, (it) => ({ ...it, buyerIds: [id] }))}
      onDelete={() => setItems((current) => current.filter((it) => it.id !== item.id))}
      onCategoryChange={(id) => updateItem(item.id, (it) => ({ ...it, category_id: id || null }))}
      onUpdate={(field, value) => updateItem(item.id, (it) => editItem(it, field, value))}
      onKeepName={() => keepNames([item])}
      onPrintedName={() => putPrintedBack([item])}
      bindSwipe={bindSwipe}
      avatarSize={avatarSize}
    />
  )
  // Several receipts on one bill: their items under each one's photo.
  const itemGroups = several
    ? receipt.receipts
        .map((r) => ({ receipt: r, items: items.filter((it) => it.receiptId === r.id) }))
        .filter((g) => g.items.length)
    : []
  const mismatches = receipt.phase === 'done' ? receiptMismatches(receipt.receipts, items) : []
  const otherItems = items.filter((it) => !itemGroups.some((g) => g.receipt.id === it.receiptId))

  return (
    <>
      <div className="page new-bill">
        <header className="page-header">
          <button type="button" className="icon-btn" aria-label="Cancel" title="Cancel" disabled={saving} onClick={close}>
            <CloseIcon />
          </button>
          <h1 ref={headingRef} tabIndex={inQueue ? -1 : undefined}>
            New bill
          </h1>
        </header>

        {queued && (
          <>
            <QueueStrip queue={queue} shownId={queued.id} disabled={saving} onOpen={openOther} />
            <p className="visually-hidden" role="status">
              Receipt {queueIds.indexOf(queued.id) + 1} of {queueIds.length}
            </p>
          </>
        )}

        {/* What's typed during a save wouldn't be in the bill it's writing. */}
        <div className="new-bill-body" inert={saving}>
          <div className="new-bill-cols">
            <div className="new-bill-group">
              <button
                type="button"
                className={`group-field ${groupId ? '' : 'is-empty'}`}
                aria-haspopup="dialog"
                disabled={saving}
                onClick={() => setPickingGroup(true)}
              >
                <GroupsNavIcon size={20} className="group-field-icon" />
                <span className="group-field-text">
                  <span className="group-field-label">Group</span> <span className="group-field-value">{groupName}</span>
                </span>
                <ChevronIcon size={18} className="group-field-chev" />
              </button>
              {start.resumed && !saving && (
                <div className="new-bill-resumed">
                  <span>{queued ? "You didn't finish these receipts last time." : "You didn't finish this bill last time."}</span>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={async () => {
                      if (queued) {
                        if (await stopQueue()) clearQueue()
                      } else {
                        discard()
                        onStartOver()
                      }
                    }}
                  >
                    Start over
                  </button>
                </div>
              )}
              {groupData.error && (
                <p className="status-error">
                  {groupData.error}{' '}
                  <button type="button" className="btn-link" onClick={groupData.retry}>
                    Try again
                  </button>
                </p>
              )}
            </div>

            {only && receiptSection}

            {pickingService && (
              <div className="new-bill-main">
                {receipt.error && <p className="status-error">{receipt.error}</p>}
                {askMode && <ReceiptModeChoice mode={mode} onChange={setMode} />}
                <ScanServicePicker
                  heading={receipt.phase === 'failed' ? 'Try again with' : several ? 'Read them with' : 'Read it with'}
                  services={receipt.services}
                  selectedId={receipt.service?.id}
                  onSelect={receipt.selectService}
                  onSetUp={setUpService}
                />
                <button type="button" className="btn-link" onClick={receipt.skip}>
                  {hasItems ? 'Keep the items as they are' : 'Type it in instead'}
                </button>
              </div>
            )}
            {/* Hidden, not removed: an item half typed is still there after. */}
            <div className="new-bill-main" hidden={pickingService}>
              <label className="new-bill-field">
                Bill name
                <input
                  ref={nameRef}
                  type="text"
                  value={name}
                  placeholder="What was it for?"
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && save()}
                />
              </label>
              {!showItems ? (
                <>
                  <label className="new-bill-field">
                    Amount
                    <input
                      type="text"
                      className="mono new-bill-amount"
                      inputMode="decimal"
                      pattern={AMOUNT_INPUT_PATTERN}
                      value={amountText}
                      placeholder={format(0)}
                      onChange={(e) => setAmountText(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && save()}
                    />
                  </label>
                  {!reading && (
                    <button type="button" className="ghost-row" onClick={startItems}>
                      <PlusIcon size={16} />
                      List the items instead
                    </button>
                  )}
                </>
              ) : (
                <>
                  <ItemNames
                    items={items}
                    offer={isOnline && (queued ? queued.found?.serviceId : receipt.foundBy) === 'spatial'}
                    onKeep={keepNames}
                    onPrinted={putPrintedBack}
                    onSuggest={suggestNames}
                    disabled={saving}
                  />
                  {hasItems && (
                    <div className="receipt-tape">
                      {itemGroups.map((g) => (
                        <Fragment key={g.receipt.id}>
                          <ReceiptPhoto file={g.receipt.file} label={`Photo ${numberOf(g.receipt.id)}`} />
                          {g.items.map(itemRow)}
                        </Fragment>
                      ))}
                      {itemGroups.length > 0 && otherItems.length > 0 && <p className="photo-row-other">Added by hand</p>}
                      {otherItems.map(itemRow)}
                      <div className="receipt-total-row">
                        <span>Total</span>
                        <span className="mono">{format(total)}</span>
                      </div>
                      {mismatches.map((m) => (
                        <ReceiptTotalCheck key={m.id} items={m.items} receipt={m.receipt} label={several ? `Photo ${numberOf(m.id)}` : null} />
                      ))}
                    </div>
                  )}
                  <AddItemForm nameRef={itemNameRef} onAdd={addItem} onPendingChange={setItemPending} />
                  {!hasItems && (
                    <button type="button" className="btn-link" onClick={() => setItemizing(false)}>
                      Enter one amount instead
                    </button>
                  )}
                </>
              )}
              {reading && receipt.soFar.length > 0 && (
                <FoundSoFar items={receipt.soFar} label={several ? `Photo ${numberOf(receipt.readingId)}` : null} />
              )}
            </div>

            {!only && receiptSection}

            {!pickingService && (
              <div className="new-bill-details">
                <NewBillDetails
                  group={group}
                  members={activeMembers}
                  categories={categories}
                  paidBy={paidBy}
                  onPaidBy={setPaidByChoice}
                  buyerIds={buyerIds}
                  onToggleBuyer={(id) => setBuyersChoice(toggle(buyerIds, id))}
                  onOnlyBuyer={(id) => setBuyersChoice([id])}
                  categoryId={categoryId}
                  onCategory={setCategoryChoice}
                  date={date}
                  onDate={setDate}
                  note={note}
                  onNote={setNote}
                  avatarSize={avatarSize}
                />
              </div>
            )}
          </div>
        </div>

        <div className="save-bar">
          {error && <p className="status-error">{error}</p>}
          {!pickingService && blocked && (
            <p className="save-note" id="save-note">
              {blocked}
            </p>
          )}
          <div className="save-actions">
            {queued && (
              <button type="button" className="btn-secondary" disabled={saving} onClick={skipReceipt}>
                Skip
              </button>
            )}
            {pickingService ? (
              <button type="button" className="btn-primary" disabled={!receipt.service} onClick={startScan}>
                {!receipt.service
                  ? `No service can read ${several ? 'all of these files' : 'this file'}`
                  : several
                    ? `Scan ${toRead} receipt${toRead === 1 ? '' : 's'}`
                    : `Scan with ${receipt.service.name}`}
              </button>
            ) : (
              <button
                ref={saveRef}
                type="button"
                className="btn-primary"
                disabled={Boolean(blocked) || saving}
                aria-describedby={blocked ? 'save-note' : undefined}
                onClick={save}
              >
                {saving ? 'Saving…' : total ? `${saveLabel} · ${format(total)}` : saveLabel}
              </button>
            )}
          </div>
        </div>
      </div>

      {pickingGroup && <GroupPickerSheet onPick={pickGroup} onClose={() => setPickingGroup(false)} />}
      {confirmSheet && <ConfirmSheet {...confirmSheet} />}
    </>
  )
}

// The pictures of several receipts, where more can be dropped on a computer.
function ReceiptsArea({ canDrop, room, onFiles, onProblem, children }) {
  const computer = useMediaQuery(COMPUTER_QUERY)
  const { over, dropProps } = useFileDrop({ onFiles, onProblem, room, disabled: !computer || !canDrop })
  return (
    <div className="receipt-swap" {...dropProps}>
      {children}
      {over && (
        <div className="drop-zone">
          <p className="empty-card-title">Drop to add more</p>
        </div>
      )}
    </div>
  )
}
