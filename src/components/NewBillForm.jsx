import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { parseAmount, AMOUNT_INPUT_PATTERN } from '../lib/parseNumber'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { enqueueBillDraft } from '../lib/offlineOutbox'
import { categoryFromLastTime } from '../lib/categoryFromLastTime'
import { ArrowRightIcon } from './icons'

// The group page's "New bill" row. One form, not a choice between two
// (that used to be a per-space Settings toggle — gone now, one form is
// simpler). The Amount field sits on the same line as the title, at a
// quarter of the row's width, and uses the exact same disabled-until-
// there's-a-title fade the submit arrow already does (see
// .row-submit-btn) rather than a separate visibility mechanism — disabled
// doubles as "not worth touching yet" and "not yet visible," so there's
// only one thing to keep in sync, and no layout shift when it fades in
// since its width is always reserved. An amount typed here creates the
// bill with one item already in place (BillView's simple one-item view);
// left blank, it's the exact same zero-item bill "Add bill" has always
// created. `inputRef` lets the page's empty state move you to the title
// field. `bills` and `categories` are the group's: a bill named like an
// earlier one starts with that one's category (see categoryFromLastTime),
// shown and changeable on the bill itself.
export default function NewBillForm({
  groupId,
  userId,
  myParticipantId,
  members,
  bills,
  categories,
  onError,
  onDraftSaved,
  inputRef,
}) {
  const [title, setTitle] = useState('')
  const [amountText, setAmountText] = useState('')
  // A ref as well as state: two Enter presses can land in the same tick,
  // before a re-render has disabled the button, and each would otherwise
  // insert its own bill.
  const submittingRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const navigate = useNavigate()
  const { isOnline } = useOnlineStatus()
  const canDraftOffline = Boolean(groupId && userId && myParticipantId)
  const formDisabled = !isOnline && !canDraftOffline

  async function createBill(e) {
    e.preventDefault()
    if (!isOnline && !canDraftOffline) {
      onError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    if (!title.trim() || submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    try {
      if (!isOnline) {
        await saveOfflineDraft(title.trim())
      } else {
        await insertBill(title.trim())
      }
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  async function saveOfflineDraft(trimmed) {
    const hasAmountText = amountText.trim() !== ''
    const parsedAmount = hasAmountText ? parseAmount(amountText) : null
    if (hasAmountText && Number.isNaN(parsedAmount)) {
      onError('Enter a valid amount or leave it blank.')
      return
    }
    // Match online NewBillForm: a 0 amount creates no 0-priced item.
    const normalizedAmount = parsedAmount === 0 ? null : parsedAmount
    const buyerIds = (members || []).filter((m) => m.active).map((m) => m.id)
    const res = await enqueueBillDraft({
      userId,
      groupId,
      title: trimmed,
      amount: normalizedAmount,
      paidBy: myParticipantId,
      categoryId: categoryFromLastTime(trimmed, bills, categories),
      buyerIds: normalizedAmount !== null ? buyerIds : [],
    })
    if (!res.ok) {
      onError(res.error)
      return
    }
    setTitle('')
    setAmountText('')
    onDraftSaved?.(res.entry)
  }

  async function insertBill(trimmed) {
    const { data, error: createError } = await supabase
      .from('bills')
      .insert({
        group_id: groupId,
        title: trimmed,
        created_by: userId,
        paid_by: myParticipantId,
        category_id: categoryFromLastTime(trimmed, bills, categories),
      })
      .select()
      .single()

    if (createError) {
      onError(createError.message)
      return
    }
    // An amount typed into the Amount field (only reachable once a title's
    // been typed) creates the bill with one item already in place (name
    // mirrors the bill title, so it stays hidden behind BillView's simple
    // one-item view) — same shape BillView's add-item form creates by
    // hand, just done here so the bill lands there already filled in.
    // Leaving it blank creates the bill with no items yet, same as this
    // app has always done — it then expects more than one item, i.e.
    // today's ordinary itemized bill.
    const amount = parseAmount(amountText)
    if (amount) {
      const { data: item, error: itemError } = await supabase
        .from('items')
        .insert({ bill_id: data.id, name: trimmed, unit_price: amount, quantity: 1, total_price: amount })
        .select()
        .single()
      if (itemError) {
        // The bill itself was created fine — only this fast-path item
        // failed to attach. Surfaced as an error and left un-navigated,
        // rather than silently landing on what'd look like an empty,
        // amount-less bill with no explanation for where the typed amount
        // went — the bill's still reachable normally from the list.
        onError(`Bill created, but the amount didn't save: ${itemError.message}`)
        return
      }
      const buyerIds = members.filter((m) => m.active).map((m) => m.id)
      if (item && buyerIds.length) {
        const { error: sharesError } = await supabase
          .from('item_shares')
          .insert(buyerIds.map((id) => ({ item_id: item.id, member_id: id, shares: 1 })))
        // Bill and item both exist and are visible either way — a failure
        // here just leaves that one item unassigned, fixable directly from
        // its own row (see BillView's toggleBuyer), not worth blocking the
        // navigation below over.
        if (sharesError) console.error('Failed to assign new bill item to members:', sharesError.message)
      }
    }
    setTitle('')
    setAmountText('')
    // In-app navigation, not a full page load: a reload would unmount the
    // desktop split view and throw away every in-memory cache with it.
    navigate(`/groups/${groupId}/bills/${data.id}`)
  }

  return (
    <form onSubmit={createBill} className="add-bill-row">
      <input
        ref={inputRef}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={
          isOnline
            ? 'New bill (e.g. Lidl - Tuesday)'
            : canDraftOffline
              ? 'New bill (saved offline)'
              : 'Reconnect to add a new bill'
        }
        aria-label="New bill"
        disabled={formDisabled}
      />
      <input
        value={amountText}
        onChange={(e) => setAmountText(e.target.value)}
        placeholder="Amount"
        inputMode="decimal"
        pattern={AMOUNT_INPUT_PATTERN}
        disabled={formDisabled || !title.trim()}
        className="add-bill-amount-input"
        aria-label="Amount (optional — leave blank to itemize)"
      />
      <button type="submit" className="row-submit-btn" disabled={formDisabled || !title.trim() || submitting} aria-label="Add bill">
        <ArrowRightIcon size={16} />
      </button>
    </form>
  )
}
