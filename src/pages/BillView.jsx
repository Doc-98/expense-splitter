import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import AmountInput from '../components/AmountInput'
import BackButton from '../components/BackButton'
import BillPicking from '../components/BillPicking'
import BillSplit from '../components/BillSplit'
import BillTiles from '../components/BillTiles'
import BillTools from '../components/BillTools'
import ConfirmSheet from '../components/ConfirmSheet'
import ItemNames from '../components/ItemNames'
import ItemSheet from '../components/ItemSheet'
import MoneyQuestion from '../components/MoneyQuestion'
import PayerDrawer from '../components/PayerDrawer'
import { PrintableBillRecap } from '../components/PrintableRecap'
import QueuedBill from '../components/QueuedBill'
import ReceiptSlip, { SlipItem } from '../components/ReceiptSlip'
import ReceiptTotalCheck from '../components/ReceiptTotalCheck'
import RollingAmount from '../components/RollingAmount'
import ShareButton from '../components/ShareButton'
import { LoadingState, SkeletonLines } from '../components/Skeleton'
import { SplitSwitch } from '../components/SplitChoice'
import { PencilIcon } from '../components/icons'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { applyDateInputValue, toDateInputValue } from '../lib/billDate'
import { computeBillParts } from '../lib/billParts'
import { bringIntoView } from '../lib/bringIntoView'
import { categoryColor } from '../lib/categoryPalette'
import { buildBillCsvRows, downloadCsv, toCsv } from '../lib/csv'
import { shortDay, today } from '../lib/dayWords'
import { getGroupViewPreferences } from '../lib/groupViewPreferences'
import { handedOver, soundsLikeMoney } from '../lib/handedMoney'
import { groupItemsByCategory } from '../lib/itemGroups'
import { scannedItemFields } from '../lib/itemMath'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { round2 } from '../lib/money'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { growsOn, isGrowingInto, pageArrived, shrinkIntoRow } from '../lib/pageGrowth'
import { fetchAllGroupMembers } from '../lib/members'
import { createOptimisticWrites } from '../lib/optimisticWrites'
import { useStepBack } from '../lib/pageTrail'
import { parseAmount } from '../lib/parseNumber'
import { choiceFromPayers, onePayer, payerNames, payersToSave } from '../lib/payerSplit'
import { useQueuedBill } from '../lib/receiptQueue'
import { receiptMismatches } from '../lib/receiptTotal'
import { formatBillRecap } from '../lib/recapText'
import { countItems, sharersNote, totalReminder } from '../lib/splitWords'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { asPayments, turnIntoPayments } from '../lib/turnedBills'
import { useBillData } from '../lib/useBillData'
import { useBillItemActions } from '../lib/useBillItemActions'
import { useBillScan } from '../lib/useBillScan'
import { useConfirm } from '../lib/useConfirm'
import { SPLIT_MEDIA_QUERY, useMediaQuery } from '../lib/useMediaQuery'
import { useOpening } from '../lib/useOpening'
import { usePicking } from '../lib/usePicking'
import { useSwipeToDelete } from '../lib/useSwipeToDelete'

// The entrance, last row included (.is-opening in motion.css).
const OPENING_MS = 1200
// The receipt shrinking away once it's a payment (money.css).
const SHRINK_MS = 500

// A saved bill: what it came to, who shares it and how much each one's part
// is, and its items on a receipt. Tapping somebody shows their part of
// everything. The pencil turns the same page into its own form, with the
// switch, tiles and item sheet of the new bill page (NewBill.jsx); every
// change is saved as it's made.
//
// What it shows from the database, and keeping that current, is
// useBillData's job; changes to items are useBillItemActions'.
//
// There's no stored "one amount" or "by item": a bill with exactly one item
// is one amount, until more are added. One that used to list items keeps them
// on that amount (items.set_aside), for when it goes back to them.
export default function BillView() {
  const { groupId, billId } = useParams()
  // Another bill can take this one's place, from the list beside it or the
  // row of receipts: it starts afresh, and a scan still being read stays with
  // the bill it was for.
  return <Bill key={billId} groupId={groupId} billId={billId} />
}

function Bill({ groupId, billId }) {
  const stepBack = useStepBack()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const { format } = useCurrency()
  const beside = useMediaQuery(SPLIT_MEDIA_QUERY)
  const { confirm, sheetProps: confirmSheet } = useConfirm()
  const { bind: bindSwipe } = useSwipeToDelete()
  // Saved just now from several receipts, with more of them to go through.
  const queued = useQueuedBill(billId)

  const {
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
  } = useBillData({ groupId, billId })

  // Opened from its row in the list: the page grows out of it...
  const [opening] = useOpening(() => isGrowingInto(billId), OPENING_MS)
  useLayoutEffect(() => {
    if (bill) pageArrived()
  }, [bill])
  // ...and shrinks back into it on the way out.
  function closeBill(event) {
    if (!growsOn(event)) return
    event.preventDefault()
    shrinkIntoRow(billId, () => stepBack(`/groups/${groupId}`))
  }

  const [editing, setEditing] = useState(false)
  // Whose parts are being looked at: tapped, one or several.
  const [focus, setFocus] = useState([])
  // The item whose sheet is open: its id, or 'new'.
  const [openItem, setOpenItem] = useState(null)
  const [fixingPayers, setFixingPayers] = useState(false)
  // Chosen on the switch while there's still one item or none.
  const [howChoice, setHowChoice] = useState(null)
  // { to, items, failedLoads }: just switched, until the items that go with it
  // are here, or couldn't be loaded.
  const [switched, setSwitched] = useState(null)
  // What the bill came to before its amount became items, for them to add up to.
  const [aim, setAim] = useState(0)

  const ready = itemsStatus === 'ready'
  // Until the items are here, the parts come from what the list knew of them.
  const known = ready ? items : (expected?.items ?? [])
  const total = ready ? round2(items.reduce((sum, it) => sum + Number(it.total_price), 0)) : (expected?.total ?? 0)
  // A name an AI suggested is checked on the receipt.
  const oneAmount = known.length === 1 && !known[0].name_suggested
  // What the bill listed before it became this one amount.
  const aside = (known.length === 1 && known[0].set_aside) || []
  const how = known.length > 1 ? 'items' : aside.length ? 'total' : (howChoice ?? (oneAmount ? 'total' : 'items'))
  const switching = switched?.items === items && switched.failedLoads === failedLoads
  const billTitle = bill?.title ?? ''
  // Offline, and never opened on this device: only the message about it.
  const missing = !bill && itemsStatus === 'error' && !isOnline

  const activeMembers = allMembers.filter((m) => m.active)
  const me = allMembers.find((m) => m.userId === user?.id)
  const nameOf = (id) => (id === me?.id ? 'You' : allMembers.find((m) => m.id === id)?.name || 'Someone')
  const { people: parts, unassigned } = computeBillParts({
    bill: { id: billId, paid_by: bill?.paid_by },
    billPayers,
    items: known,
    members: allMembers,
    myParticipantId: me?.id,
  })
  // Nobody to split with in the Personal space, or in a group of one.
  const shared = Boolean(group) && !group.is_personal && (activeMembers.length > 1 || parts.length > 1)

  // Everybody picking their own items on it. Who had what is changed there
  // until it's settled, so it can't be here, nor while that isn't known.
  const pickingLive = usePicking(billId, isOnline && shared)
  const { picking } = pickingLive
  const unsettled = Boolean(picking) && picking.phase !== 'settled'
  const sharesLocked = shared && (unsettled || picking === undefined)

  // Who a new item is split with: the bill's own choice if there is one,
  // otherwise everyone. Never somebody who has left since.
  const activeIds = activeMembers.map((m) => m.id)
  const chosenBuyers = (bill?.default_buyer_ids ?? []).filter((id) => activeIds.includes(id))
  // Until a second item is added, whoever shares the first. Not of an amount
  // that has others waiting.
  const firstBuyers = items.length === 1 && !aside.length ? items[0].item_shares.map((s) => s.member_id).filter((id) => activeIds.includes(id)) : []
  const defaultBuyerIds = unsettled ? picking.people.map((p) => p.id) : firstBuyers.length ? firstBuyers : chosenBuyers.length ? chosenBuyers : activeIds

  const { addItem, addScannedItems, setItemsAside, bringItemsBack, setBuyers, deleteItem, updateItem, setAmount, keepNames, putPrintedBack, suggestNames } =
    useBillItemActions({
      groupId,
      billId,
      billTitle: bill?.title,
      items,
      setItems,
      refreshItems,
      setError,
      deletingIdsRef,
      itemWritesPendingRef,
      defaultBuyerIds,
      billCategoryId: bill?.category_id,
      categories,
    })

  // ---------- The bill's own fields ----------

  // Shown at once, and put back if it can't be saved. One after another, who
  // paid included, so quick changes land in the order they were made. The bill
  // reloads after the last one, for what somebody else changed meanwhile.
  const [writeBill] = useState(createOptimisticWrites)
  async function changeBill(patch, send) {
    if (!isOnline) return setError(OFFLINE_READ_ONLY_MESSAGE)
    setError(null)
    billWritesPendingRef.current++
    const { idle, error: writeError } = await writeBill('bill', {
      before: { ...bill, payers: billPayers },
      patch,
      show: ({ payers: shownPayers, ...fields }) => {
        setBill((b) => b && { ...b, ...fields })
        if (shownPayers) setBillPayers(shownPayers)
      },
      send: async () => {
        const { error: sendError } = await send()
        if (sendError) throw sendError
      },
    })
    billWritesPendingRef.current--
    if (writeError) setError(writeError.message)
    if (idle) refreshBill()
  }
  const saveBill = (patch) => changeBill(patch, () => supabase.from('bills').update(patch).eq('id', billId))

  // set_bill_payers() does it all or nothing, so a bill is never left with
  // nobody who paid.
  function savePayers(choice) {
    const { paidBy, payers } = payersToSave(choice, total)
    changeBill({ paid_by: paidBy, payers }, () =>
      supabase.rpc('set_bill_payers', { target_bill_id: billId, single_paid_by: paidBy, payers })
    )
  }

  const payers = billPayers.length ? choiceFromPayers(billPayers) : onePayer(bill?.paid_by ?? null)
  const payerSum = round2(billPayers.reduce((sum, p) => sum + Number(p.amount), 0))
  const payerMismatch = confirmed && ready && billPayers.length > 0 && payerSum !== total

  // ---------- Only money handed over ----------

  const handed = confirmed && ready && isOnline && shared && !queued ? handedOver({ paid_by: bill.paid_by, bill_payers: billPayers, items }) : null
  const askMoney = handed && (editing || (!bill.real_bill && soundsLikeMoney(billTitle)))
  // 'asking' until it's a payment, then 'turned'
  const [turning, setTurning] = useState(null)
  // The same if it's asked for again, so it can't be turned twice.
  const turnRef = useRef(null)
  const hereRef = useRef(true)
  useEffect(() => {
    hereRef.current = true
    return () => {
      hereRef.current = false
    }
  }, [])

  async function turnIntoPayment() {
    setError(null)
    setTurning('asking')
    if (turnRef.current?.[0].bill_id !== billId) turnRef.current = asPayments([billId])
    try {
      // A name just typed goes along.
      while (billWritesPendingRef.current > 0 || itemWritesPendingRef.current.size > 0) await new Promise((resolve) => setTimeout(resolve, 50))
      lettingGoRef.current = 'now'
      await turnIntoPayments(groupId, turnRef.current)
    } catch (err) {
      lettingGoRef.current = err.code ? null : 'asked'
      setTurning(null)
      if (err.code) {
        setError(`It's still a bill: ${loadErrorMessage(err)}`)
        refreshBill()
        refreshItems()
      } else setError("No answer came back, so it may be a payment already or not. Try again: it can't be turned twice.")
      return
    }
    setTurning('turned')
    if (!prefersReducedMotion()) await new Promise((resolve) => setTimeout(resolve, SHRINK_MS))
    if (hereRef.current) navigate(`/groups/${groupId}/history`, { replace: true, state: { open: turnRef.current[0].payment_id } })
  }

  // ---------- Its items ----------

  function saveAmount(text) {
    const amount = parseAmount(text)
    if (!Number.isFinite(amount) || !text.trim() || round2(amount) === total) return
    if (!isOnline) return setError(OFFLINE_READ_ONLY_MESSAGE)
    if (items.length) setAmount(items[0], round2(amount))
    else addItem({ name: billTitle, unit_price: round2(amount), quantity: 1, total_price: round2(amount) })
  }

  // What the items set aside add up to, and what they should: the amount, if
  // it was changed since.
  const asideTotal = round2(aside.reduce((sum, it) => sum + Number(it.total_price), 0))
  const aimOnReturn = asideTotal === total ? 0 : total

  // Nothing is lost either way: the items wait on the amount that takes their
  // place, and come back as they were.
  async function changeHow(next) {
    if (switching || sharesLocked) return
    setError(null)
    const sharing = parts.filter((p) => p.items.length).map((p) => p.id)
    const swap = next === 'items' ? aside.length > 0 && bringItemsBack : items.length > 1 && (() => setItemsAside(sharing.length ? sharing : defaultBuyerIds))
    if (swap) {
      setSwitched({ to: next, items, failedLoads })
      if (!(await swap())) return setSwitched(null)
    }
    setAim(next === 'total' ? 0 : aside.length ? aimOnReturn : total)
    setHowChoice(next)
  }

  // Tapped while editing: in or out of the amount, or of every item.
  function toggleSharing(id) {
    if (!isOnline) return setError(OFFLINE_READ_ONLY_MESSAGE)
    if (switching || sharesLocked) return
    const leaving = known.length ? parts.some((p) => p.id === id && p.items.length) : defaultBuyerIds.includes(id)
    const change = (ids) => (leaving ? ids.filter((x) => x !== id) : [...ids.filter((x) => x !== id), id])
    for (const item of items) setBuyers(item, change(item.item_shares.map((s) => s.member_id)))
    if (items.length !== 1) saveBill({ default_buyer_ids: change(defaultBuyerIds) })
  }

  // The first item's people go on to the next ones, once there is one.
  const keepFirstBuyers = () => {
    if (unsettled) return
    const usual = chosenBuyers.length ? chosenBuyers : activeIds
    if (!firstBuyers.length || (firstBuyers.length === usual.length && firstBuyers.every((id) => usual.includes(id)))) return
    saveBill({ default_buyer_ids: firstBuyers.length < activeIds.length ? firstBuyers : null })
  }

  async function saveItem(id, changes) {
    if (!isOnline) return setError(OFFLINE_READ_ONLY_MESSAGE)
    if (id !== 'new') return updateItem(items.find((it) => it.id === id), changes)
    if (how === 'total' && oneAmount) setAim(aside.length ? aimOnReturn : total)
    if (await addItem(changes)) keepFirstBuyers()
  }

  // ---------- Scanning onto it ----------

  // After a scan that doesn't add up: the bill as it was before it (items,
  // and what they came to), and the total printed on the receipt.
  const [scanCheck, setScanCheck] = useState(null)
  // The last scan was Free OCR, which reads names just as printed.
  const [readAsPrinted, setReadAsPrinted] = useState(false)
  // As the bill is when the scan ends, not as it was when it started.
  const latestRef = useRef(null)
  useEffect(() => {
    // Still one amount, though the switch may be on items already.
    const amount = oneAmount && (how === 'total' || aim === total)
    latestRef.current = { items, total, amount, aside, asideTotal, aimOnReturn, addScannedItems, keepFirstBuyers }
  })
  const { reading, problem: scanProblem, setProblem: setScanProblem, scan } = useBillScan({
    groupId,
    title: bill?.title,
    categories,
    onScanned: addScan,
  })
  async function addScan(found, receiptTotal, onDevice) {
    const listed = found.map((p) => scannedItemFields(p, []))
    const comesTo = round2(listed.reduce((sum, it) => sum + it.total_price, 0))
    // Usually the receipt of the very amount that's there.
    const waiting = latestRef.current.aside.length
    const instead =
      latestRef.current.amount &&
      (await confirm({
        title: `Use the receipt instead of ${format(latestRef.current.total)}?`,
        body: `It lists ${countItems(found.length)}, ${format(comesTo)} in all. ${
          waiting ? `The ${countItems(waiting)} kept aside go with the amount: keep both to have them back.` : "Keep both if they're for different things."
        }`,
        confirmLabel: 'Use the receipt',
        cancelLabel: 'Keep both',
        tone: 'primary',
      }))
    const now = latestRef.current
    const [mismatch] = receiptMismatches([{ id: 'scan', total: receiptTotal }], listed)
    setReadAsPrinted(onDevice)
    if (!instead && waiting) setAim(now.aimOnReturn)
    setScanCheck(mismatch ? { items: now.items, before: instead ? 0 : now.aside.length ? now.asideTotal : now.total, receipt: mismatch.receipt } : null)
    if (await now.addScannedItems(found, { replacing: instead ? now.items : null })) now.keepFirstBuyers()
    else setScanCheck(null)
  }
  // Follows the items as they're corrected, once the scanned ones are there.
  const scannedTotal = scanCheck && items !== scanCheck.items ? round2(total - scanCheck.before) : null
  const scanIsOff = !reading && scannedTotal !== null && scannedTotal !== scanCheck.receipt

  // ---------- What it says ----------

  const canEdit = isOnline && confirmed && ready
  // Everyone while it's edited, to bring them in; otherwise who's part of it.
  const shownPeople = (
    editing
      ? [...parts, ...activeMembers.filter((m) => !parts.some((p) => p.id === m.id)).map((member) => ({ id: member.id, member, isYou: member.id === me?.id, share: 0, paid: 0, items: [] }))].sort(
          (a, b) => (b.id === me?.id) - (a.id === me?.id) || allMembers.findIndex((m) => m.id === a.id) - allMembers.findIndex((m) => m.id === b.id)
        )
      : parts
  ).map((p) => ({ ...p, sharing: known.length ? p.items.length > 0 : editing && defaultBuyerIds.includes(p.id) }))
  const focused = editing ? [] : focus.filter((id) => parts.some((p) => p.id === id))
  const looking = focused.length > 0
  const people = shownPeople.map((p) => {
    const name = nameOf(p.id)
    const paid = payers.ids.includes(p.id)
    return {
      id: p.id,
      member: p.member,
      isYou: p.isYou,
      name,
      amount: p.share,
      on: p.sharing,
      paid,
      pressed: editing ? p.sharing : focused.includes(p.id),
      lit: focused.includes(p.id),
      dim: looking && !focused.includes(p.id),
      label: `${name}, ${p.sharing ? format(p.share) : 'not sharing it'}${paid ? ', paid' : ''}`,
    }
  })
  const partOf = (item) =>
    round2(parts.filter((p) => focused.includes(p.id)).reduce((sum, p) => sum + (p.items.find((it) => it.id === item.id)?.amount ?? 0), 0))
  const focusedTotal = round2(parts.filter((p) => focused.includes(p.id)).reduce((sum, p) => sum + p.share, 0))

  const mine = parts.find((p) => p.isYou)
  const [standing, standingClass] = looking
    ? [`${focused.length > 1 ? 'Together' : focused[0] === me?.id ? 'Your part' : `${nameOf(focused[0])}'s part`}, of ${format(total)}`]
    : !shared || !known.length
      ? ['']
      : !mine
        ? ['You are not involved']
        : mine.net === 0
          ? ['Even']
          : mine.net > 0
            ? [`You lent ${format(mine.net)}`, 'is-lent']
            : [`You borrowed ${format(-mine.net)}`, 'is-borrowed']

  const category = categories.find((c) => c.id === bill?.category_id)
  const date = bill ? toDateInputValue(bill.created_at) : today()
  const meta = [
    category?.name,
    group && !group.is_personal && payers.ids[0] && `${payerNames(payers.ids, nameOf)} paid`,
    bill && shortDay(date),
  ].filter(Boolean)
  const reminder = editing && aim !== total && how === 'items' ? totalReminder(aim, total, items.length > 0, format) : null

  function exportCsv() {
    const { header, rows } = buildBillCsvRows(items, allMembers, categories, bill?.category_id)
    downloadCsv(`${(billTitle || 'bill').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv`, toCsv(header, rows))
  }

  const grouped = getGroupViewPreferences().itemCategoryDisplay === 'grouped' && categories.length > 0
  function slipItem(item) {
    const own = item.category_id && item.category_id !== bill?.category_id && categories.find((c) => c.id === item.category_id)
    const shownCategory = own || category
    const ids = item.item_shares.map((s) => s.member_id)
    const inIt = focused.some((id) => ids.includes(id))
    const amount = looking && inIt ? partOf(item) : Number(item.total_price)
    const uneven = item.item_shares.some((s) => Number(s.shares) !== Number(item.item_shares[0].shares))
    const note = looking
      ? inIt && amount !== Number(item.total_price) && `of ${format(item.total_price)}`
      : [own && !grouped && own.name, shared && sharersNote(ids, activeIds, nameOf), shared && uneven && 'split unevenly'].filter(Boolean).join(' · ')
    return (
      <SlipItem
        key={item.id}
        item={item}
        color={shownCategory ? categoryColor(shownCategory.color) : 'var(--border-strong)'}
        note={note}
        amount={amount}
        dim={looking && !inIt}
        disabled={!canEdit}
        onOpen={() => setOpenItem(item.id)}
        swipe={canEdit ? bindSwipe(item.id, () => deleteItem(item.id)) : undefined}
      />
    )
  }

  function startEditing() {
    setFocus([])
    setEditing(true)
  }
  function stopEditing() {
    setEditing(false)
    setHowChoice(null)
    setSwitched(null)
    setAim(0)
  }

  // The pencil floats over the page, except where something else does already.
  const inHeader = beside || Boolean(queued)
  const opened = openItem === 'new' ? null : items.find((it) => it.id === openItem)
  const flip = (id) => setFocus((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))

  // Until the bill itself is here, what the list knew of it is only to look
  // at. `inert` rather than disabled, so nothing fades as the page opens.
  const content = (
    <div className="bill-content">
      <div className="bill-top" inert={!confirmed}>
        <h1 className="bill-title">
          {editing ? (
            <TitleInput title={billTitle} onSave={(title) => saveBill({ title })} />
          ) : (
            <span className="bill-title-text">{billTitle}</span>
          )}
        </h1>
        <p className="bill-meta">
          <span>
            {category && <span className="category-dot" style={{ background: categoryColor(category.color) }} />}
            {meta.join(' · ')}
          </span>
        </p>
        <Fold open={editing}>
          <div className="bill-switch">
            <SplitSwitch how={switching ? switched.to : how} onChange={changeHow} alone={!shared} disabled={!isOnline || sharesLocked} />
          </div>
        </Fold>
        <div className="split-figure" hidden={missing} inert={switching}>
          {editing && how === 'total' ? (
            <AmountField total={total} disabled={!isOnline} onSave={saveAmount} />
          ) : (
            <div className="split-total mono">
              <span className="bill-total-figure">
                <RollingAmount text={ready || expected ? format(looking ? focusedTotal : total) : '—'} />
              </span>
            </div>
          )}
          <p className={standingClass} role="status">
            {standing}
          </p>
        </div>
        {shared && (editing || known.length > 0) && (
          <BillSplit people={people} total={total} slices={!editing} disabled={editing && (!isOnline || sharesLocked)} onPerson={editing ? toggleSharing : flip} />
        )}
        {editing && unsettled && <p className="pick-sub pick-locked">Who had what is changed by picking, until everything is settled.</p>}
        {editing && shared && picking === undefined && pickingLive.failed && (
          <p className="status-error" role="alert">
            Couldn&rsquo;t tell whether people are picking on this bill, so who had what can&rsquo;t be changed yet.{' '}
            <button type="button" className="btn-link" disabled={!isOnline} onClick={pickingLive.reload}>
              Try again
            </button>
          </p>
        )}
        {shared && ready && unassigned !== 0 && (
          <p className="split-unassigned">{format(unassigned)} isn't shared by anyone yet.</p>
        )}
        <Fold open={editing}>
          <div className="bill-tiles">
            <BillTiles
              members={allMembers.filter((m) => m.active || payers.ids.includes(m.id))}
              nameOf={nameOf}
              categories={categories}
              categoryId={bill?.category_id ?? null}
              onCategory={(id) => saveBill({ category_id: id })}
              payers={shared ? payers : null}
              total={total}
              onPayers={savePayers}
              date={date}
              onDate={(day) => saveBill({ created_at: applyDateInputValue(bill.created_at, day) })}
              note={bill?.note ?? ''}
              onNote={(note) => saveBill({ note: note || null })}
              disabled={!isOnline}
            />
          </div>
        </Fold>
        {payerMismatch && (
          <p className="status-error">
            {payerNames(payers.ids, nameOf)} paid {format(payerSum)}, but the bill is {format(total)} now.{' '}
            <button type="button" className="btn-link" disabled={!isOnline} onClick={() => setFixingPayers(true)}>
              Fix it
            </button>
          </p>
        )}
        {error && <p className="status-error">{error}</p>}
        {bill?.note?.trim() && !editing && <p className="bill-note">{bill.note}</p>}
        {shared && ready && !editing && !queued && (
          <BillPicking
            live={pickingLive}
            canStart={activeMembers.length > 1 && items.length > 1 && how === 'items' && !reading}
            groupId={groupId}
            billId={billId}
            billTitle={billTitle}
            members={allMembers}
            items={items}
            myId={me?.id}
            nameOf={nameOf}
            disabled={!canEdit}
            onChanged={refreshItems}
            onGuest={async () => setAllMembers(await fetchAllGroupMembers(groupId))}
          />
        )}
      </div>

      {/* The items can be here before the bill is. While they aren't, what's
          shown instead (loading, or a way to try again) stays usable. */}
      <div className="bill-items" inert={(!confirmed && ready) || switching}>
        {ready && (how === 'items' || reading) && (
          <ItemNames items={items} offer={readAsPrinted} onKeep={keepNames} onPrinted={putPrintedBack} onSuggest={suggestNames} disabled={!isOnline} />
        )}
        {missing ? null : how === 'total' && !reading ? (
          !editing && (
            <p className="bill-one-amount">{aside.length ? `One amount. Its ${countItems(aside.length)} are kept aside.` : 'One amount, no items.'}</p>
          )
        ) : (
          <ReceiptSlip>
            {how === 'items' &&
              (grouped
                ? groupItemsByCategory(items, categories, bill?.category_id).map((g) => (
                    <Fragment key={g.key}>
                      <div className="item-group-head">
                        {g.category && <span className="category-dot" style={{ background: categoryColor(g.category.color) }} />}
                        {g.category?.name ?? 'No category'}
                        <span className="item-group-total mono">{format(g.total)}</span>
                      </div>
                      {g.items.map(slipItem)}
                    </Fragment>
                  ))
                : items.map(slipItem))}
            {reading ? (
              <p className="slip-empty is-reading" role="status" ref={bringIntoView}>
                Reading the receipt with {reading.service}…{reading.progress !== null && ` ${reading.progress}%`}
                {reading.found > 0 && ` · ${countItems(reading.found)} so far`}
              </p>
            ) : (
              ready && items.length === 0 && <p className="slip-empty">No items yet</p>
            )}
            {itemsStatus === 'loading' && (
              <LoadingState label="Loading items…">
                <SkeletonLines count={Math.min(expected?.items.length || 3, 8)} />
              </LoadingState>
            )}
            {itemsStatus === 'error' && items.length === 0 && isOnline && (
              <p className="status-error" role="alert">
                Couldn't load this bill's items.{' '}
                <button type="button" className="btn-link" onClick={refreshItems}>
                  Try again
                </button>
              </p>
            )}
            {reminder && (
              <p className="slip-reminder" role="status">
                {reminder}
              </p>
            )}
            {scanIsOff && <ReceiptTotalCheck items={scannedTotal} receipt={scanCheck.receipt} />}
          </ReceiptSlip>
        )}
        {scanProblem && (
          <p className="status-error" role="alert">
            {scanProblem}
          </p>
        )}
      </div>
      {askMoney && (
        <MoneyQuestion
          handed={handed}
          me={me?.id}
          nameOf={nameOf}
          quiet={editing}
          busy={turning !== null}
          onPayment={turnIntoPayment}
          onRealBill={() => saveBill({ real_bill: true })}
        />
      )}
    </div>
  )

  return (
    <div className={`page bill-page ${queued ? 'has-queue' : ''} ${opening ? 'is-opening' : ''} ${editing ? 'is-editing' : ''} ${turning === 'turned' ? 'is-turned' : ''}`} inert={turning !== null}>
      <header className="page-header bill-header">
        <BackButton to={`/groups/${groupId}`} onClick={closeBill} />
        {inHeader && !editing && (
          <button type="button" className="btn-secondary btn-with-icon" disabled={!canEdit} onClick={startEditing}>
            <PencilIcon size={18} />
            Edit the bill
          </button>
        )}
        <ShareButton
          icon
          menuAlign="right"
          label="Share recap"
          title={bill?.title}
          getText={() => formatBillRecap({ ...bill, payers: billPayers }, items, allMembers, format, categories)}
          onExportCsv={exportCsv}
        />
      </header>

      {queued ? (
        <QueuedBill queued={queued} title={bill?.title} total={ready ? total : null} busy={editing}>
          {content}
        </QueuedBill>
      ) : (
        content
      )}

      <BillTools
        editing={editing}
        pencil={!inHeader}
        disabled={!canEdit}
        hint={reading ? 'Reading the receipt…' : how === 'items' ? countItems(items.length) : aside.length ? `One amount, ${countItems(aside.length)} kept aside` : 'One amount, no items'}
        onEdit={startEditing}
        onDone={stopEditing}
        onAdd={() => setOpenItem('new')}
        onReceipt={scan}
        onProblem={setScanProblem}
      />

      <PrintableBillRecap bill={{ ...bill, payers: billPayers }} items={items} members={allMembers} categories={categories} />

      {(openItem === 'new' || opened) && (
        <ItemSheet
          key={openItem}
          item={opened}
          people={shared && !sharesLocked ? allMembers.filter((m) => m.active || opened?.item_shares.some((s) => s.member_id === m.id)) : []}
          startWith={defaultBuyerIds}
          myId={me?.id}
          nameOf={nameOf}
          categories={categories}
          billCategoryId={bill?.category_id}
          tally={items.length ? `${items.length} listed · ${format(total)}` : null}
          onSave={(changes) => saveItem(openItem, changes)}
          onRemove={() => deleteItem(openItem)}
          onClose={() => setOpenItem(null)}
        />
      )}
      {fixingPayers && (
        <PayerDrawer members={allMembers} nameOf={nameOf} choice={payers} total={total} onChange={savePayers} onClose={() => setFixingPayers(false)} />
      )}
      {confirmSheet && <ConfirmSheet {...confirmSheet} />}
    </div>
  )
}

function Fold({ open, children }) {
  return (
    <div className={`bill-fold ${open ? 'is-open' : ''}`} inert={!open}>
      <div>{children}</div>
    </div>
  )
}

// Both save when you're done with them, and go back to what was there when
// left empty. `text` is null while they aren't being typed in.
function TitleInput({ title, onSave }) {
  const [text, setText] = useState(null)
  function finish() {
    if (text?.trim() && text.trim() !== title) onSave(text.trim())
    setText(null)
  }
  return (
    <input
      type="text"
      className="bill-title-input"
      aria-label="Bill name"
      value={text ?? title}
      onChange={(e) => setText(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
    />
  )
}

function AmountField({ total, disabled, onSave }) {
  const [text, setText] = useState(null)
  return (
    <AmountInput
      value={text ?? (total ? total.toFixed(2) : '')}
      disabled={disabled}
      onChange={setText}
      onBlur={() => {
        if (text !== null) onSave(text)
        setText(null)
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
    />
  )
}
