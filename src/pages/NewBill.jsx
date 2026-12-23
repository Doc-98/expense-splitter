import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { CurrencyOverride } from '../context/CurrencyProvider'
import { parseAmount, AMOUNT_INPUT_PATTERN } from '../lib/parseNumber'
import { applyDateInputValue, toDateInputValue } from '../lib/billDate'
import { categoryFromLastTime } from '../lib/categoryFromLastTime'
import { editItem, itemsFromScan, itemsTotal, makeItem, removeNewBill, saveNewBill } from '../lib/newBill'
import {
  clearHandoff,
  clearUnfinished,
  holdHandoff,
  keepUnfinished,
  peekHandoff,
  peekUnfinished,
} from '../lib/newBillHandoff'
import { enqueueBillDraft } from '../lib/offlineOutbox'
import { getCachedGroupCurrency } from '../lib/groupCurrencyCache'
import { getGroupViewPreferences } from '../lib/groupViewPreferences'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { recordGroupVisit } from '../lib/recentGroups'
import { generateUuid } from '../lib/uuid'
import { useConfirm } from '../lib/useConfirm'
import { useNewBillGroup } from '../lib/useNewBillGroup'
import { useOnlineStatus } from '../lib/onlineStatus'
import { useReceiptScan } from '../lib/useReceiptScan'
import { useSafeBack } from '../lib/useSafeBack'
import { useSwipeToDelete } from '../lib/useSwipeToDelete'
import AddItemForm from '../components/AddItemForm'
import ConfirmSheet from '../components/ConfirmSheet'
import GroupPickerSheet from '../components/GroupPickerSheet'
import ItemRow from '../components/ItemRow'
import NewBillDetails from '../components/NewBillDetails'
import PhotoSources from '../components/PhotoSources'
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
export default function NewBill() {
  const [round, setRound] = useState(0)
  return <NewBillStart key={round} onStartOver={() => setRound((n) => n + 1)} />
}

function NewBillStart({ onStartOver }) {
  const { user } = useAuth()
  const { groupId: routeGroupId } = useParams()
  const location = useLocation()
  // What was carried here: a photo from the camera button, or everything
  // filled in before a trip to Scan settings (see newBillHandoff.js).
  const [start] = useState(() => {
    const carried = peekHandoff(location.state?.handoff) || peekHandoff(location.key)
    const unfinished = peekUnfinished(location.pathname, user.id)
    // A receipt on its own joins the unfinished bill instead of wiping it.
    if (unfinished && (!carried || !carried.items)) return { ...unfinished, ...carried, ...(carried && { phase: 'choose' }), resumed: true }
    return carried || {}
  })
  useEffect(() => {
    clearHandoff()
    if (peekUnfinished(location.pathname, user.id)) clearUnfinished()
  }, [location.pathname, user.id])
  const [groupId, setGroupId] = useState(start.groupId || routeGroupId || null)
  const groupData = useNewBillGroup(groupId)
  const currency = groupId ? groupData.group?.currency_code || getCachedGroupCurrency(groupId) : null

  return (
    <CurrencyOverride code={currency}>
      <NewBillPage
        start={start}
        groupId={groupId}
        setGroupId={setGroupId}
        groupData={groupData}
        onStartOver={onStartOver}
      />
    </CurrencyOverride>
  )
}

function NewBillPage({ start, groupId, setGroupId, groupData, onStartOver }) {
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const { format } = useCurrency()
  const navigate = useNavigate()
  const location = useLocation()
  const { groupId: routeGroupId } = useParams()
  const leave = useSafeBack(routeGroupId ? `/groups/${routeGroupId}` : '/')
  const { confirm, sheetProps: confirmSheet } = useConfirm()
  const { bind: bindSwipe } = useSwipeToDelete()
  const { avatarSize } = getGroupViewPreferences()

  const [name, setName] = useState(start.name || '')
  const [amountText, setAmountText] = useState(start.amountText || '')
  const [items, setItems] = useState(start.items || [])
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
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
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

  const receipt = useReceiptScan({
    initial: start,
    categories,
    // Scanning again replaces what the last scan found, not items typed in.
    onItems: (parsed) => setItems((current) => [...current.filter((it) => !it.scanned), ...itemsFromScan(parsed, categories)]),
  })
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
  const focusNameRef = useRef(Boolean(groupId) && !start.file && !location.state?.scan)
  useEffect(() => {
    if (focusNameRef.current) nameRef.current?.focus()
  }, [])

  function pickGroup(id) {
    setPickingGroup(false)
    if (id === groupId) return
    // Payer, split and categories belong to the group they were picked in.
    setGroupId(id)
    setPaidByChoice(null)
    setBuyersChoice(null)
    setCategoryChoice(undefined)
    setItems((current) => current.map((it) => ({ ...it, category_id: null, buyerIds: null })))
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
    file: receipt.file,
    phase: receipt.phase === 'done' || receipt.phase === 'skipped' ? receipt.phase : 'choose',
    found: receipt.found,
    serviceId: receipt.service?.id,
    billId: billIdRef.current,
    tried,
  }
  const started = Boolean(name.trim() || amountText.trim() || note.trim() || hasItems || receipt.file)

  // Scan settings is another page: keep everything for the way back.
  function setUpService(serviceId) {
    holdHandoff(location.key, { ...filledIn, phase: 'choose', serviceId })
    settledRef.current = true
    navigate('/scan-settings')
  }

  // Leaving any other way than Save or Discard keeps what was filled in.
  // Leaving during a save doesn't, unless that save turns out to fail.
  const settledRef = useRef(false)
  const savingRef = useRef(false)
  const openRef = useRef(true)
  const keepRef = useRef(null)
  useEffect(() => {
    keepRef.current = () => started && keepUnfinished(location.pathname, user.id, filledIn)
  })
  useEffect(() => {
    openRef.current = true
    return () => {
      openRef.current = false
      if (!settledRef.current && !savingRef.current) keepRef.current()
    }
  }, [])

  function updateItem(id, update) {
    setItems((current) => current.map((it) => (it.id === id ? update(it) : it)))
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
    if (reading) return 'You can save once the receipt is read.'
    if (!name.trim()) return 'Give the bill a name to save it.'
    if (!showItems && !amountValid) return "That amount isn't a number."
    if (showItems && itemPending) return "Add the item you're typing, or clear it, to save."
    if (!isOnline && tried) return "You're offline. Reconnect to finish saving this bill."
    if (!isOnline && hasItems) return "You're offline. A bill with separate items can be saved once you're back."
    return null
  }
  const blocked = blockedReason()

  async function save() {
    if (blocked || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setError(null)
    const title = name.trim()
    const now = new Date().toISOString()
    const createdAt = date === toDateInputValue(now) ? now : applyDateInputValue(now, date)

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
      finish(result.ok ? null : result.error, `/groups/${groupId}`, {
        notice: 'Saved offline — will sync when you reconnect.',
        confirmed: true,
      })
      return
    }

    billIdRef.current ??= generateUuid()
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
    setTried(true)
    finish(result.error, `/groups/${groupId}/bills/${billIdRef.current}`)
  }

  function finish(problem, to, state) {
    if (problem) {
      savingRef.current = false
      setSaving(false)
      setError(problem)
      if (!openRef.current) {
        keepUnfinished(location.pathname, user.id, { ...filledIn, billId: billIdRef.current, tried: isOnline || tried })
      }
      return
    }
    settledRef.current = true
    recordGroupVisit(groupId)
    // Gone back already while it was saving: stay where they are now.
    if (!openRef.current) return
    // Replaces this page, so Back from the bill doesn't return to the form.
    navigate(to, { replace: true, state })
  }

  const knownName = groupsListCache.get(GROUPS_LIST_CACHE_KEY)?.find((g) => g.id === groupId)?.name
  const groupName = !groupId ? 'Choose a group' : group?.name || knownName || 'Your group'

  const receiptSection = (
    <section className="new-bill-receipt" aria-label="Receipt">
      {!receipt.file ? (
        isOnline ? (
          <PhotoSources onFile={receipt.chooseFile} />
        ) : (
          <div className="photo-empty">
            <p>You're offline. Scanning a receipt needs a connection.</p>
          </div>
        )
      ) : (
        <>
          <ReceiptSwap
            file={receipt.file}
            compact={receipt.phase === 'done'}
            canDrop={isOnline && !reading}
            canChoose={pickingService}
            onFile={receipt.chooseFile}
          />
          {reading && (
            <div className="scan-progress">
              <div className="scan-line">
                <span role="status">Reading the receipt with {receipt.service?.name}…</span>
                <button type="button" className="btn-link" onClick={receipt.stop}>
                  Stop
                </button>
              </div>
              <span className={`scan-bar ${receipt.progress === null ? 'is-waiting' : ''}`} aria-hidden="true">
                <i style={receipt.progress === null ? undefined : { width: `${receipt.progress}%` }} />
              </span>
              <p className="muted">You can fill in the rest while it reads.</p>
            </div>
          )}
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
              Scan this receipt
            </button>
          )}
          {!isOnline && !reading && receipt.phase !== 'done' && (
            <p className="muted">You're offline. This receipt can be scanned once you're back.</p>
          )}
        </>
      )}
    </section>
  )

  return (
    <>
      <div className="page new-bill">
        <header className="page-header">
          <button type="button" className="icon-btn" aria-label="Cancel" title="Cancel" disabled={saving} onClick={close}>
            <CloseIcon />
          </button>
          <h1>New bill</h1>
        </header>

        <div className="new-bill-body">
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
                  <span>You didn't finish this bill last time.</span>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => {
                      discard()
                      onStartOver()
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

            {receipt.file && receiptSection}

            {pickingService && (
              <div className="new-bill-main">
                {receipt.error && <p className="status-error">{receipt.error}</p>}
                <ScanServicePicker
                  heading={receipt.phase === 'failed' ? 'Try again with' : 'Read it with'}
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
                  {hasItems && (
                    <div className="receipt-tape">
                      {items.map((item) => (
                        <ItemRow
                          key={item.id}
                          item={{
                            ...item,
                            item_shares: (item.buyerIds || buyerIds).map((id) => ({ member_id: id, shares: 1 })),
                          }}
                          members={activeMembers}
                          categories={categories}
                          billCategoryId={categoryId}
                          hideBuyers={!group || group.is_personal}
                          onToggleBuyer={(id) =>
                            updateItem(item.id, (it) => ({ ...it, buyerIds: toggle(it.buyerIds || buyerIds, id) }))
                          }
                          onOnlyBuyer={(id) => updateItem(item.id, (it) => ({ ...it, buyerIds: [id] }))}
                          onDelete={() => setItems((current) => current.filter((it) => it.id !== item.id))}
                          onCategoryChange={(id) => updateItem(item.id, (it) => ({ ...it, category_id: id || null }))}
                          onUpdate={(field, value) => updateItem(item.id, (it) => editItem(it, field, value))}
                          bindSwipe={bindSwipe}
                          avatarSize={avatarSize}
                        />
                      ))}
                      <div className="receipt-total-row">
                        <span>Total</span>
                        <span className="mono">{format(total)}</span>
                      </div>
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
            </div>

            {!receipt.file && receiptSection}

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
          {pickingService ? (
            <button type="button" className="btn-primary" disabled={!receipt.service} onClick={receipt.scan}>
              {receipt.service ? `Scan with ${receipt.service.name}` : 'No service can read this file'}
            </button>
          ) : (
            <>
              {error && <p className="status-error">{error}</p>}
              {blocked && (
                <p className="save-note" id="save-note">
                  {blocked}
                </p>
              )}
              <button
                type="button"
                className="btn-primary"
                disabled={Boolean(blocked) || saving}
                aria-describedby={blocked ? 'save-note' : undefined}
                onClick={save}
              >
                {saving ? 'Saving…' : total ? `Save bill · ${format(total)}` : 'Save bill'}
              </button>
            </>
          )}
        </div>
      </div>

      {pickingGroup && <GroupPickerSheet onPick={pickGroup} onClose={() => setPickingGroup(false)} />}
      {confirmSheet && <ConfirmSheet {...confirmSheet} />}
    </>
  )
}
