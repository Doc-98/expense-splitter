import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { CurrencyOverride } from '../context/CurrencyProvider'
import { parseAmount, AMOUNT_INPUT_PATTERN } from '../lib/parseNumber'
import { applyDateInputValue, toDateInputValue } from '../lib/billDate'
import { editItem, itemsFromScan, itemsTotal, makeItem, saveNewBill } from '../lib/newBill'
import { clearHandoff, holdHandoff, peekHandoff } from '../lib/newBillHandoff'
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
import ReceiptPhoto from '../components/ReceiptPhoto'
import ScanServicePicker from '../components/ScanServicePicker'
import { CheckIcon, ChevronIcon, CloseIcon, GroupsNavIcon, PlusIcon } from '../components/icons'

// Adding a bill, on one page: group, receipt, name, amount or items, and
// details. Opened by the floating buttons (FloatingBillButtons.jsx), at
// /bills/new from the main page and /groups/:groupId/bills/new from a
// group, where that group is already chosen but can still be changed.
//
// Nothing is written until Save: everything lives in this page's state, so
// closing it leaves nothing behind. Money shows in the chosen group's
// currency, which isn't always the one in the URL.
export default function NewBill() {
  const { groupId: routeGroupId } = useParams()
  const location = useLocation()
  // What was carried here: a photo from the camera button, or everything
  // filled in before a trip to Scan settings (see newBillHandoff.js).
  const [start] = useState(() => peekHandoff(location.state?.handoff) || peekHandoff(location.key) || {})
  useEffect(() => clearHandoff(), [])
  const [groupId, setGroupId] = useState(start.groupId || routeGroupId || null)
  const groupData = useNewBillGroup(groupId)
  const currency = groupId ? groupData.group?.currency_code || getCachedGroupCurrency(groupId) : null

  return (
    <CurrencyOverride code={currency}>
      <NewBillPage start={start} groupId={groupId} setGroupId={setGroupId} groupData={groupData} />
    </CurrencyOverride>
  )
}

function NewBillPage({ start, groupId, setGroupId, groupData }) {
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
  const [categoryId, setCategoryId] = useState(start.categoryId || null)
  const [date, setDate] = useState(() => start.date || toDateInputValue(new Date()))
  const [note, setNote] = useState(start.note || '')
  const [pickingGroup, setPickingGroup] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const { group, members, categories } = groupData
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
    setCategoryId(null)
    setItems((current) => current.map((it) => ({ ...it, category_id: null, buyerIds: null })))
  }

  // Scan settings is another page: keep everything for the way back.
  function setUpService(serviceId) {
    holdHandoff(location.key, {
      groupId,
      name,
      amountText,
      items,
      itemizing,
      paidByChoice,
      buyersChoice,
      categoryId,
      date,
      note,
      file: receipt.file,
      phase: 'choose',
      found: receipt.found,
      serviceId,
    })
    navigate('/scan-settings')
  }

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
    const started = name.trim() || amountText.trim() || note.trim() || hasItems || itemPending || receipt.file
    if (
      started &&
      !(await confirm({ title: 'Discard this bill?', body: 'Nothing has been saved yet.', confirmLabel: 'Discard' }))
    ) {
      return
    }
    leave()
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
    if (!isOnline && hasItems) return "You're offline. A bill with separate items can be saved once you're back."
    return null
  }
  const blocked = blockedReason()

  // One id for as long as the page is open, so trying again can't save the
  // bill twice (see saveNewBill).
  const billIdRef = useRef(null)
  const triedRef = useRef(false)
  const savingRef = useRef(false)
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
      { retry: triedRef.current }
    )
    triedRef.current = true
    finish(result.error, `/groups/${groupId}/bills/${billIdRef.current}`)
  }

  function finish(problem, to, state) {
    if (problem) {
      savingRef.current = false
      setSaving(false)
      setError(problem)
      return
    }
    recordGroupVisit(groupId)
    // Replaces this page, so Back from the bill doesn't return to the form.
    navigate(to, { replace: true, state })
  }

  const knownName = groupsListCache.get(GROUPS_LIST_CACHE_KEY)?.find((g) => g.id === groupId)?.name
  const groupName = !groupId ? 'Choose a group' : group?.name || knownName || 'Your group'

  const receiptSection = (
    <section className="new-bill-receipt" aria-label="Receipt">
      {!receipt.file ? (
        <div className="photo-empty">
          <p>
            {isOnline
              ? 'Got the receipt? Scan it and the items fill in for you.'
              : "You're offline. Scanning a receipt needs a connection."}
          </p>
          {isOnline && <PhotoSources onFile={receipt.chooseFile} />}
        </div>
      ) : (
        <>
          <ReceiptPhoto file={receipt.file} compact={receipt.phase === 'done'} />
          {pickingService && <PhotoSources compact onFile={receipt.chooseFile} />}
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
          <button type="button" className="icon-btn" aria-label="Cancel" title="Cancel" onClick={close}>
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

            {pickingService ? (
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
            ) : (
              <div className="new-bill-main">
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
            )}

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
                  onCategory={setCategoryId}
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
