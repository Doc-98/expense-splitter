import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { CurrencyOverride } from '../context/CurrencyProvider'
import { parseAmount } from '../lib/parseNumber'
import { applyDateInputValue, toDateInputValue } from '../lib/billDate'
import { bringIntoView } from '../lib/bringIntoView'
import { computeBillParts } from '../lib/billParts'
import { categoryFromLastTime } from '../lib/categoryFromLastTime'
import { categoryColor } from '../lib/categoryPalette'
import { keptName, printedNameBack, renamesFor, withGroupNames } from '../lib/itemNames'
import { saveRenames } from '../lib/itemRenames'
import { round2 } from '../lib/money'
import { itemsFromScan, itemsTotal, makeItem, removeNewBill, saveNewBill } from '../lib/newBill'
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
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { recordGroupVisit } from '../lib/recentGroups'
import { onePayer, payerGap, payersToSave } from '../lib/payerSplit'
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
import { countItems, sharersNote, splitLine, totalReminder } from '../lib/splitWords'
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
import { stepBackUnseen, useReturnWithNotice } from '../lib/pageTrail'
import { usePageArrived } from '../lib/usePageArrived'
import { centreOf, useInk } from '../context/InkContext'
import { receiptMismatches } from '../lib/receiptTotal'
import { useSwipeToDelete } from '../lib/useSwipeToDelete'
import AddReceiptButton from '../components/AddReceiptButton'
import AmountInput from '../components/AmountInput'
import BillSplit from '../components/BillSplit'
import BillTiles from '../components/BillTiles'
import ConfirmSheet from '../components/ConfirmSheet'
import FoundSoFar from '../components/FoundSoFar'
import GroupPickerSheet from '../components/GroupPickerSheet'
import ItemNames from '../components/ItemNames'
import ItemSheet from '../components/ItemSheet'
import PhotoSources from '../components/PhotoSources'
import QueueDone from '../components/QueueDone'
import QueueStrip from '../components/QueueStrip'
import ReceiptModeChoice from '../components/ReceiptModeChoice'
import ReceiptPhoto from '../components/ReceiptPhoto'
import ReceiptSlip, { SlipItem } from '../components/ReceiptSlip'
import ReceiptStrip from '../components/ReceiptStrip'
import ReceiptTotalCheck from '../components/ReceiptTotalCheck'
import ReceiptSwap from '../components/ReceiptSwap'
import RollingAmount from '../components/RollingAmount'
import ScanServicePicker from '../components/ScanServicePicker'
import { SplitQuestion, SplitSwitch } from '../components/SplitChoice'
import { CheckIcon, ChevronIcon, CloseIcon, GroupsNavIcon, PlusIcon, ScanIcon } from '../components/icons'

const ASK_GROUP_MS = 450

// Adding a bill, on one page: its name, how it's split (one total, or item by
// item), who shares it, and four tiles for the rest. Opened by the floating buttons (FloatingBillButtons.jsx), at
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

  const [name, setName] = useState(start.name || '')
  const [amountText, setAmountText] = useState(start.amountText || '')
  const [ownItems, setItems] = useState(start.items || [])
  // 'total' or 'items', null until chosen. A receipt is always items, also one
  // still to come (they backed out of the camera).
  const [howChoice, setHow] = useState(
    start.how ?? (queued || start.items?.length || location.state?.scan ? 'items' : null)
  )
  // The total typed before switching to items, for them to add up to.
  const [aim, setAim] = useState(start.aim || 0)
  // The item whose sheet is open: its id, or 'new'.
  const [openItem, setOpenItem] = useState(null)
  // null for these means "the usual": paid by you, split with everyone.
  const [payersChoice, setPayersChoice] = useState(start.payersChoice || null)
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
  const payers = payersChoice || onePayer(me?.id ?? null)
  const everyone = activeMembers.map((m) => m.id)
  const buyerIds = buyersChoice || everyone
  // Nobody to split with in the Personal space, or in a group of one.
  const shared = Boolean(group) && !group.is_personal && everyone.length > 1
  const alone = Boolean(group) && !shared
  const how = howChoice ?? (alone ? 'total' : null)
  const nameOf = (id) => (id === me?.id ? 'You' : members.find((m) => m.id === id)?.name || 'Someone')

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
  const amount = amountText.trim() ? parseAmount(amountText) : 0
  const amountValid = Number.isFinite(amount)
  const typedTotal = amountValid ? round2(amount) : 0
  const listed = itemsTotal(items)
  const total = how === 'items' ? listed : typedTotal

  // What's saved: the items, or the total as the one item of the bill.
  const rows =
    how === 'items'
      ? items
      : total
        ? [makeItem({ name: name.trim() || 'Item', unit_price: total, quantity: 1, total_price: total })]
        : []
  const peopleOf = (item) => item.buyerIds || buyerIds
  const saved = payersToSave(payers, total)
  const { people: parts } = computeBillParts({
    bill: { id: 'new', paid_by: saved.paidBy },
    billPayers: saved.payers,
    items: rows.map((it) => ({ ...it, item_shares: peopleOf(it).map((id) => ({ member_id: id, shares: 1 })) })),
    members: activeMembers,
    myParticipantId: me?.id,
  })
  const byItem = how === 'items' && hasItems
  const people = activeMembers.map((member) => {
    const on = byItem ? items.some((it) => peopleOf(it).includes(member.id)) : buyerIds.includes(member.id)
    const part = parts.find((p) => p.id === member.id)?.share ?? 0
    const paid = payers.ids.includes(member.id)
    return {
      id: member.id,
      member,
      isYou: member.id === me?.id,
      name: nameOf(member.id),
      amount: part,
      on,
      paid,
      label: `${nameOf(member.id)}, ${on ? (total ? format(part) : 'shares it') : 'not sharing it'}${paid ? ', paid' : ''}`,
    }
  })

  // Straight to the name when there's nothing else to do first. Not on a
  // phone, where the keyboard would cover the question.
  const computer = useMediaQuery(COMPUTER_QUERY)
  const nameRef = useRef(null)
  const amountRef = useRef(null)
  const focusNameRef = useRef(computer && Boolean(groupId) && !queued && !start.receipts?.length && !location.state?.scan)
  useEffect(() => {
    if (focusNameRef.current) nameRef.current?.focus()
  }, [])
  // From the main page: the group first, once the page has opened.
  const askGroupRef = useRef(!groupId && !queued && !start.receipts?.length && !start.resumed)
  useEffect(() => {
    if (!askGroupRef.current) return
    const timer = setTimeout(() => setPickingGroup(true), ASK_GROUP_MS)
    return () => clearTimeout(timer)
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
    setPayersChoice(null)
    setBuyersChoice(null)
    setCategoryChoice(undefined)
    setItems((current) => withGroupNames(current, new Map()).map((it) => ({ ...it, category_id: null, buyerIds: null })))
  }

  const filledIn = {
    groupId,
    name,
    amountText,
    items,
    how: howChoice,
    aim,
    payersChoice,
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
  const carry = { groupId, payersChoice: payersChoice && { ids: payersChoice.ids, typed: {} }, buyersChoice }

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
      draft: { ...filledIn, how: 'items', receipts: undefined, phase: undefined },
    })
  }

  // Another receipt of the queue, with this one kept as it is.
  function openOther(other) {
    if (saving) return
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
  // One amount and a list of items each wait for the other: switching never
  // loses what was entered.
  function changeHow(next) {
    if (next === how) return
    if (next === 'items') setAim(typedTotal === listed ? 0 : typedTotal)
    else if (listed) setAmountText(listed.toFixed(2))
    setHow(next)
  }
  // Chosen from the two cards: on to the amount.
  const focusAmountRef = useRef(false)
  function choose(next) {
    focusAmountRef.current = next === 'total'
    changeHow(next)
  }
  useEffect(() => {
    if (how === 'total' && focusAmountRef.current) amountRef.current?.focus()
    focusAmountRef.current = false
  }, [how])

  // In the group's order, whoever was tapped first.
  const inOrder = (ids) => everyone.filter((id) => ids.includes(id))
  // With items listed, leaving somebody out takes them off every one.
  function tapPerson(id) {
    const leaving = people.find((p) => p.id === id).on
    const change = (ids) => (leaving ? ids.filter((x) => x !== id) : inOrder([...ids, id]))
    setBuyersChoice(change(buyerIds))
    if (byItem) setItems((current) => current.map((it) => (it.buyerIds ? { ...it, buyerIds: change(it.buyerIds) } : it)))
  }

  // From the item's sheet. One shared by the page's own people follows them.
  function saveItem(id, { buyerIds: chosen, ...patch }) {
    const own = chosen && {
      buyerIds: chosen.length === buyerIds.length && chosen.every((x) => buyerIds.includes(x)) ? null : inOrder(chosen),
    }
    if (id === 'new') setItems((current) => [...current, makeItem({ ...patch, ...own })])
    else {
      const named = ('name' in patch || 'name_suggested' in patch) && { named: true }
      setItems((current) => current.map((it) => (it.id === id ? { ...it, ...patch, ...own, ...named } : it)))
    }
  }
  const removeItem = (id) => setItems((current) => current.filter((it) => it.id !== id))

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
    if (started && !(await confirm({ title: 'Discard this bill?', body, confirmLabel: 'Discard' }))) return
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
    if (!how) return 'Choose how to split it.'
    if (how === 'items' && !hasItems) return isOnline ? 'Add an item, or scan the receipt.' : 'Add an item.'
    if (how === 'total' && !amountValid) return "That amount isn't a number."
    if (how === 'total' && !total) return 'Type how much it was.'
    if (shared && rows.some((it) => !peopleOf(it).length)) return 'Choose who shares it.'
    if (payerGap(payers, total) !== 0) return "What each one paid doesn't add up to the total."
    if (!name.trim()) return 'Give the bill a name to save it.'
    if (!isOnline && tried) return "You're offline. Reconnect to finish saving this bill."
    if (!isOnline && how === 'items') return "You're offline. A bill with separate items can be saved once you're back."
    if (!isOnline && saved.payers.length) return "You're offline. A bill several people paid can be saved once you're back."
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
        paidBy: saved.paidBy,
        categoryId,
        buyerIds,
        createdAt,
      })
      finish(result.ok ? null : result.error, null)
      return
    }

    const splitWithEveryone = buyerIds.length === activeMembers.length
    const result = await saveNewBill(
      supabase,
      {
        id: billIdRef.current,
        groupId,
        title,
        note: note.trim(),
        paidBy: saved.paidBy,
        payers: saved.payers,
        categoryId,
        createdAt,
        createdBy: user.id,
        defaultBuyerIds: buyerIds.length && !splitWithEveryone ? buyerIds : null,
        items: rows.map((it) => ({ ...it, buyerIds: peopleOf(it) })),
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
    else if (cameFromList(groupId)) stepBackUnseen(() => navigate(-1))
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
    else {
      changeHow('items')
      receipt.scan()
    }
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
              {canAdd && pickingService && (
                <AddReceiptButton className="btn-link" room={room} onFiles={receipt.add} onProblem={setFileProblem}>
                  Add another receipt
                </AddReceiptButton>
              )}
            </>
          )}
          {reading && (
            <div className="scan-progress" ref={inQueue ? undefined : bringIntoView}>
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

  const billCategory = categories.find((c) => c.id === categoryId)
  function slipItem(item) {
    const own = item.category_id && item.category_id !== categoryId && categories.find((c) => c.id === item.category_id)
    const category = own || billCategory
    return (
      <SlipItem
        key={item.id}
        item={item}
        color={category ? categoryColor(category.color) : 'var(--border-strong)'}
        note={[own && own.name, shared && sharersNote(peopleOf(item), everyone, nameOf)].filter(Boolean).join(' · ')}
        onOpen={() => setOpenItem(item.id)}
        swipe={bindSwipe(item.id, () => removeItem(item.id))}
      />
    )
  }
  // Several receipts on one bill: their items under each one's photo.
  const itemGroups = several
    ? receipt.receipts
        .map((r) => ({ receipt: r, items: items.filter((it) => it.receiptId === r.id) }))
        .filter((g) => g.items.length)
    : []
  const mismatches = receipt.phase === 'done' ? receiptMismatches(receipt.receipts, items) : []
  const reminder = totalReminder(aim, listed, hasItems, format)
  const loadingGroup = Boolean(groupId) && !group && !groupData.error
  // On a computer there's a place to drop one, too.
  const withReceipt = Boolean(only) || (computer && how === 'items')
  const opened = openItem === 'new' ? null : items.find((it) => it.id === openItem)
  const otherItems = items.filter((it) => !itemGroups.some((g) => g.receipt.id === it.receiptId))

  return (
    <>
      <div className="page new-bill">
        <header className="page-header new-bill-header">
          <button type="button" className="icon-btn" aria-label="Cancel" title="Cancel" disabled={saving} onClick={close}>
            <CloseIcon />
          </button>
          <button
            type="button"
            className={`group-pill ${groupId ? '' : 'is-empty'}`}
            aria-haspopup="dialog"
            aria-label={groupId ? `Group, ${groupName}` : 'Choose a group'}
            disabled={saving}
            onClick={() => setPickingGroup(true)}
          >
            <GroupsNavIcon size={18} />
            <span>{groupName}</span>
            <ChevronIcon size={16} />
          </button>
          <h1 className="visually-hidden" ref={headingRef} tabIndex={inQueue ? -1 : undefined}>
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
          {(start.resumed || groupData.error) && (
            <div className="new-bill-group">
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
          )}

          <div className={`new-bill-cols ${withReceipt ? 'has-receipt' : ''}`}>
            {!pickingService && (
              <div className="new-bill-main">
                <label className="name-card">
                  <span>Bill name, as shown in the list</span>
                  <input
                    ref={nameRef}
                    type="text"
                    value={name}
                    placeholder="e.g. Pizza night"
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && save()}
                  />
                </label>
                {!how ? (
                  !loadingGroup && <SplitQuestion onChoose={choose} />
                ) : (
                  <>
                    <SplitSwitch how={how} onChange={changeHow} alone={alone} />
                    <div className="split-figure">
                      {shared && <p>{how === 'items' ? 'Split by who had what' : splitLine(buyerIds, nameOf, me?.id)}</p>}
                      {how === 'total' ? (
                        <AmountInput
                          ref={amountRef}
                          value={amountText}
                          onChange={(text) => {
                            setAmountText(text)
                            setAim(0)
                          }}
                          onKeyDown={(e) => e.key === 'Enter' && save()}
                        />
                      ) : (
                        <div className="split-total mono">
                          <RollingAmount text={format(total)} />
                        </div>
                      )}
                    </div>
                    {shared && (
                      <div>
                        <BillSplit people={people} total={total} onPerson={tapPerson} />
                        {how === 'total' && everyone.length > 4 && (
                          <div className="split-everyone">
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => setBuyersChoice(buyerIds.length === everyone.length ? [] : null)}
                            >
                              {buyerIds.length === everyone.length ? 'Leave everyone out' : 'Bring everyone in'}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
                <BillTiles
                  members={activeMembers}
                  nameOf={nameOf}
                  categories={groupId ? categories : null}
                  categoryId={categoryId}
                  onCategory={setCategoryChoice}
                  payers={shared || loadingGroup ? payers : null}
                  total={total}
                  onPayers={setPayersChoice}
                  date={date}
                  onDate={setDate}
                  note={note}
                  onNote={setNote}
                  loading={loadingGroup}
                />
                {how === 'total' && hasItems && (
                  <p className="muted">
                    Your {countItems(items.length)} will be back if you switch to {alone ? 'List the items' : 'Split by item'}.
                  </p>
                )}
              </div>
            )}

            {withReceipt && receiptSection}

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
            {!pickingService && how === 'items' && (
              <div className="new-bill-main new-bill-items">
                <ItemNames
                  items={items}
                  offer={isOnline && (queued ? queued.found?.serviceId : receipt.foundBy) === 'spatial'}
                  onKeep={keepNames}
                  onPrinted={putPrintedBack}
                  onSuggest={suggestNames}
                  disabled={saving}
                />
                {reading && receipt.soFar.length > 0 && (
                  <FoundSoFar items={receipt.soFar} label={several ? `Photo ${numberOf(receipt.readingId)}` : null} />
                )}
                {!(reading && !hasItems && receipt.soFar.length > 0) && (
                  <ReceiptSlip>
                    {!hasItems && <p className="slip-empty">{reading ? 'Reading the receipt…' : 'No items yet'}</p>}
                    {itemGroups.map((g) => (
                      <Fragment key={g.receipt.id}>
                        <ReceiptPhoto file={g.receipt.file} label={`Photo ${numberOf(g.receipt.id)}`} />
                        {g.items.map(slipItem)}
                      </Fragment>
                    ))}
                    {itemGroups.length > 0 && otherItems.length > 0 && <p className="photo-row-other">Added by hand</p>}
                    {otherItems.map(slipItem)}
                    {reminder && (
                      <p className="slip-reminder" role="status">
                        {reminder}
                      </p>
                    )}
                    {mismatches.map((m) => (
                      <ReceiptTotalCheck key={m.id} items={m.items} receipt={m.receipt} label={several ? `Photo ${numberOf(m.id)}` : null} />
                    ))}
                  </ReceiptSlip>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="save-bar">
          {error && <p className="status-error">{error}</p>}
          {!pickingService && (blocked || how === 'items') && (
            <div className={`save-hint ${how === 'items' ? 'has-buttons' : ''}`}>
              <p className="save-note" id="save-note">
                {blocked || `${countItems(items.length)} listed`}
              </p>
              {how === 'items' && (
                <>
                  {canAdd && (
                    <AddReceiptButton
                      className="fab fab-small"
                      label="Scan a receipt"
                      room={room}
                      onFiles={only ? receipt.add : receipt.replaceWith}
                      onProblem={setFileProblem}
                    >
                      <ScanIcon size={20} />
                    </AddReceiptButton>
                  )}
                  <button type="button" className="fab" aria-label="Add an item" aria-haspopup="dialog" disabled={saving} onClick={() => setOpenItem('new')}>
                    <PlusIcon size={24} />
                  </button>
                </>
              )}
            </div>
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

      {(openItem === 'new' || opened) && (
        <ItemSheet
          key={openItem}
          item={opened && { ...opened, item_shares: peopleOf(opened).map((id) => ({ member_id: id, shares: 1 })) }}
          people={shared ? activeMembers : []}
          startWith={buyerIds.length ? buyerIds : everyone}
          myId={me?.id}
          nameOf={nameOf}
          categories={categories}
          billCategoryId={categoryId}
          tally={hasItems ? `${items.length} listed · ${format(listed)}` : null}
          onSave={(patch) => saveItem(openItem, patch)}
          onRemove={() => removeItem(openItem)}
          onClose={() => setOpenItem(null)}
        />
      )}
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
