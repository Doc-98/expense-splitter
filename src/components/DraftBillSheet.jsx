import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useConfirm } from '../lib/useConfirm'
import { useEscapeKey } from '../lib/useEscapeKey'
import { parseAmount, AMOUNT_INPUT_PATTERN } from '../lib/parseNumber'
import { applyDateInputValue, toDateInputValue } from '../lib/billDate'
import {
  discardOutboxDraft,
  retryOutboxDraft,
  syncOutboxForUser,
  updateOutboxDraft,
  useOutboxStatus,
} from '../lib/offlineOutbox'
import { useOnlineStatus } from '../lib/onlineStatus'
import { slideAway } from '../lib/slideAway'
import BuyerPicker from './BuyerPicker'
import ConfirmSheet from './ConfirmSheet'

// Modal dialog for editing, retrying, or discarding an unsynced offline bill
// draft. Saving resets a failed draft back to pending and triggers sync
// immediately when online with a live session.
export default function DraftBillSheet({ entry, group, members = [], categories = [], onClose }) {
  const auth = useAuth()
  const session = auth?.session ?? null
  const { isOnline } = useOnlineStatus()
  const canSync = Boolean(isOnline && !session?.isOfflineFallback)
  const { entries } = useOutboxStatus(entry?.groupId || null)
  const { confirm, sheetProps: confirmSheet, isConfirming } = useConfirm()
  const panelRef = useRef(null)

  const liveEntry = entry ? entries.find((e) => e.id === entry.id) || entry : null
  const liveEntryId = liveEntry?.id ?? null
  useEscapeKey(onClose, Boolean(liveEntryId) && !isConfirming)
  useEffect(() => {
    if (liveEntryId && !isConfirming) panelRef.current?.focus()
  }, [liveEntryId, isConfirming])

  const p = liveEntry?.payload || {}
  const activeMembers = members.filter((m) => m.active)
  const hasGroupMeta = members.length > 0 || categories.length > 0

  // Strip deleted category/member IDs on load so saving repairs
  // `category_missing` and `member_missing` failures instead of re-sending
  // stale IDs that are no longer selectable in the UI.
  const initialCategoryId = (() => {
    if (!p.categoryId) return ''
    if (categories.some((c) => c.id === p.categoryId)) return p.categoryId
    if (hasGroupMeta || liveEntry?.lastErrorCode === 'category_missing') return ''
    return p.categoryId
  })()

  const initialPaidBy = (() => {
    if (!p.paidBy) return ''
    if (members.some((m) => m.id === p.paidBy)) return p.paidBy
    if (members.length > 0 || liveEntry?.lastErrorCode === 'member_missing') return ''
    return p.paidBy
  })()

  const initialBuyerIds = (() => {
    const raw = Array.isArray(p.buyerIds) ? p.buyerIds : []
    if (members.length > 0) {
      const validIds = new Set(members.map((m) => m.id))
      return raw.filter((id) => validIds.has(id))
    }
    if (liveEntry?.lastErrorCode === 'member_missing') return []
    return raw
  })()

  const [title, setTitle] = useState(p.title || '')
  const [amountText, setAmountText] = useState(p.amount != null ? String(p.amount) : '')
  const [paidBy, setPaidBy] = useState(initialPaidBy)
  const [categoryId, setCategoryId] = useState(initialCategoryId)
  const [dateValue, setDateValue] = useState(() =>
    toDateInputValue(p.createdAt || liveEntry?.createdAt || new Date().toISOString())
  )
  const [note, setNote] = useState(p.note || '')
  const [buyerIds, setBuyerIds] = useState(initialBuyerIds)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  if (!liveEntry) return null

  const isSyncing = liveEntry.status === 'syncing'
  // A pending draft that already had a transient attempt may already have been
  // committed on the server (lost response). Lock edits until sync confirms so
  // an idempotent `{ created: false }` response can't silently drop edits.
  // Permanent `'failed'` drafts were rolled back by the server and stay editable.
  const lockedAfterAttempt = liveEntry.status === 'pending' && (liveEntry.attempts || 0) > 0
  const inputsDisabled = saving || isSyncing || lockedAfterAttempt

  const paidByOptions = members.filter((m) => m.active || m.id === paidBy)
  const rawParsedAmount = amountText.trim() === '' ? null : parseAmount(amountText)
  const normalizedAmount = rawParsedAmount === 0 ? null : rawParsedAmount
  const hasAmount = normalizedAmount !== null && !Number.isNaN(normalizedAmount)

  function toggleBuyer(memberId) {
    setBuyerIds((prev) => (prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId]))
  }

  function onlyBuyer(memberId) {
    setBuyerIds([memberId])
  }

  async function handleSave(e) {
    e.preventDefault()
    if (saving || isSyncing || lockedAfterAttempt) return
    const trimmed = title.trim()
    if (!trimmed) {
      setError('Bill title is required.')
      return
    }
    if (amountText.trim() !== '' && Number.isNaN(rawParsedAmount)) {
      setError('Enter a valid amount or leave it blank.')
      return
    }
    if (!group?.is_personal && hasAmount && activeMembers.length > 0 && buyerIds.length === 0) {
      setError('Choose at least one person to split this bill with.')
      return
    }
    setSaving(true)
    setError(null)
    const nextCreatedAt = dateValue
      ? applyDateInputValue(p.createdAt || liveEntry.createdAt || new Date().toISOString(), dateValue)
      : p.createdAt || liveEntry.createdAt
    const effectiveBuyers = group?.is_personal
      ? buyerIds.length > 0
        ? buyerIds
        : activeMembers.map((m) => m.id)
      : buyerIds

    const res = await updateOutboxDraft(liveEntry.userId, liveEntry.id, {
      title: trimmed,
      amount: normalizedAmount,
      paidBy: paidBy || null,
      categoryId: categoryId || null,
      createdAt: nextCreatedAt,
      note,
      buyerIds: hasAmount ? effectiveBuyers : [],
    })
    setSaving(false)
    if (!res.ok) {
      setError(res.error || "Couldn't save changes to this draft.")
      return
    }
    if (canSync) {
      syncOutboxForUser(liveEntry.userId, supabase, { force: true })
    }
    onClose()
  }

  async function handleRetry({ clearCategory = false } = {}) {
    if (saving || isSyncing) return
    setSaving(true)
    setError(null)
    const res = await retryOutboxDraft(liveEntry.userId, liveEntry.id, { clearCategory })
    setSaving(false)
    if (!res.ok) {
      setError(res.error || "Couldn't reset this draft for retry.")
      return
    }
    if (canSync) {
      syncOutboxForUser(liveEntry.userId, supabase, { force: true })
    }
    onClose()
  }

  async function handleDiscard() {
    if (saving || isSyncing) return
    const confirmed = await confirm({
      title: `Discard "${p.title || 'this draft'}"?`,
      body: "This permanently removes the unsynced draft from this device. It won't be saved to the group.",
      confirmLabel: 'Discard draft',
    })
    if (!confirmed) return
    setSaving(true)
    await discardOutboxDraft(liveEntry.userId, liveEntry.id)
    setSaving(false)
    onClose()
  }

  return (
    <>
      <div
        ref={slideAway}
        className="modal-backdrop"
        data-own-keys
        onClick={(e) => e.target === e.currentTarget && !isConfirming && onClose()}
      >
        <div
          className="modal-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="draft-bill-title"
          tabIndex={-1}
          ref={panelRef}
          style={{ outline: 'none' }}
        >
          <h2 id="draft-bill-title">Edit offline draft</h2>
          {isSyncing && (
            <p className="status-offline" role="status">
              <span className="inline-spinner offline-banner-spinner" aria-hidden="true" />
              <span>This draft is syncing right now. Wait a moment before editing or discarding it.</span>
            </p>
          )}
          {lockedAfterAttempt && (
            <p className="status-offline" role="status">
              This draft was already sent once before the connection dropped and may already be saved on the server.
              Editing is paused until sync finishes — once synced, you can edit the bill directly.
            </p>
          )}
          {liveEntry.status === 'failed' && liveEntry.lastError && (
            <p className="status-error">{liveEntry.lastError}</p>
          )}
          {liveEntry.status === 'failed' && (
            <div className="sync-queue-actions draft-sheet-quick-actions">
              {liveEntry.lastErrorCode === 'category_missing' && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => handleRetry({ clearCategory: true })}
                  disabled={saving || isSyncing}
                >
                  Save as Uncategorized & retry
                </button>
              )}
              <button
                type="button"
                className="btn-secondary"
                onClick={() => handleRetry()}
                disabled={saving || isSyncing}
              >
                Retry
              </button>
            </div>
          )}
          {error && <p className="status-error">{error}</p>}

          <form onSubmit={handleSave} className="stacked-form">
            <label>
              Title
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Bill title"
                disabled={inputsDisabled}
                required
              />
            </label>

            <label>
              Amount (optional)
              <input
                value={amountText}
                onChange={(e) => setAmountText(e.target.value)}
                placeholder="Leave blank to itemize later"
                inputMode="decimal"
                pattern={AMOUNT_INPUT_PATTERN}
                disabled={inputsDisabled}
              />
            </label>

            {!group?.is_personal && paidByOptions.length > 0 && (
              <label>
                Paid by
                <select value={paidBy} onChange={(e) => setPaidBy(e.target.value)} disabled={inputsDisabled}>
                  <option value="">Unassigned</option>
                  {paidByOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.isGuest ? ' (guest)' : ''}
                      {!m.active ? ' (left)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label>
              Category
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} disabled={inputsDisabled}>
                <option value="">Uncategorized</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Date
              <input
                type="date"
                value={dateValue}
                max={toDateInputValue(new Date())}
                onChange={(e) => setDateValue(e.target.value)}
                disabled={inputsDisabled}
              />
            </label>

            <label>
              Note
              <textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Add a note…"
                disabled={inputsDisabled}
              />
            </label>

            {!group?.is_personal && hasAmount && (activeMembers.length > 0 || buyerIds.length > 0) && (
              <div className="detail-row">
                <span className="detail-row-label">Split with</span>
                <BuyerPicker
                  members={members}
                  selectedIds={buyerIds}
                  onToggle={toggleBuyer}
                  onOnly={onlyBuyer}
                  disabled={inputsDisabled}
                />
              </div>
            )}

            <div className="draft-sheet-actions">
              <button type="button" className="btn-secondary" onClick={handleDiscard} disabled={saving || isSyncing}>
                Discard
              </button>
              <div className="draft-sheet-actions-right">
                <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={inputsDisabled || !title.trim()}
                >
                  {saving ? 'Saving…' : 'Save draft'}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      {confirmSheet && <ConfirmSheet {...confirmSheet} />}
    </>
  )
}
