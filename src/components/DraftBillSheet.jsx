import { useEffect, useRef, useState } from 'react'
import { useEscapeKey } from '../lib/useEscapeKey'
import { parseAmount, AMOUNT_INPUT_PATTERN } from '../lib/parseNumber'
import { applyDateInputValue, toDateInputValue } from '../lib/billDate'
import { discardOutboxDraft, syncOutboxForUser, updateOutboxDraft } from '../lib/offlineOutbox'
import { useOnlineStatus } from '../lib/onlineStatus'
import BuyerPicker from './BuyerPicker'

// Modal dialog for editing or discarding an unsynced offline bill draft.
// Saving resets a failed draft back to pending and triggers sync immediately
// when online.
export default function DraftBillSheet({ entry, group, members = [], categories = [], onClose }) {
  const { isOnline } = useOnlineStatus()
  const panelRef = useRef(null)
  useEscapeKey(onClose, Boolean(entry))
  useEffect(() => {
    if (entry) panelRef.current?.focus()
  }, [entry])

  const p = entry?.payload || {}
  const [title, setTitle] = useState(p.title || '')
  const [amountText, setAmountText] = useState(p.amount != null ? String(p.amount) : '')
  const [paidBy, setPaidBy] = useState(p.paidBy || '')
  const [categoryId, setCategoryId] = useState(p.categoryId || '')
  const [dateValue, setDateValue] = useState(() => toDateInputValue(p.createdAt || entry?.createdAt || new Date().toISOString()))
  const [note, setNote] = useState(p.note || '')
  const [buyerIds, setBuyerIds] = useState(() => (Array.isArray(p.buyerIds) ? p.buyerIds : []))
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  if (!entry) return null

  const activeMembers = members.filter((m) => m.active)
  const paidByOptions = members.filter((m) => m.active || m.id === paidBy)
  const parsedAmount = amountText.trim() === '' ? null : parseAmount(amountText)
  const hasAmount = amountText.trim() !== '' && !Number.isNaN(parsedAmount)

  function toggleBuyer(memberId) {
    setBuyerIds((prev) => (prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId]))
  }

  function onlyBuyer(memberId) {
    setBuyerIds([memberId])
  }

  async function handleSave(e) {
    e.preventDefault()
    if (saving) return
    const trimmed = title.trim()
    if (!trimmed) {
      setError('Bill title is required.')
      return
    }
    if (amountText.trim() !== '' && Number.isNaN(parsedAmount)) {
      setError('Enter a valid amount or leave it blank.')
      return
    }
    setSaving(true)
    setError(null)
    const nextCreatedAt = dateValue
      ? applyDateInputValue(p.createdAt || entry.createdAt || new Date().toISOString(), dateValue)
      : p.createdAt || entry.createdAt
    const effectiveBuyers =
      hasAmount && buyerIds.length === 0 && activeMembers.length > 0
        ? activeMembers.map((m) => m.id)
        : buyerIds

    const res = await updateOutboxDraft(entry.userId, entry.id, {
      title: trimmed,
      amount: parsedAmount,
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
    if (isOnline) {
      syncOutboxForUser(entry.userId, null, { force: true })
    }
    onClose()
  }

  async function handleDiscard() {
    if (saving) return
    setSaving(true)
    await discardOutboxDraft(entry.userId, entry.id)
    setSaving(false)
    onClose()
  }

  return (
    <div className="modal-backdrop" data-own-keys onClick={(e) => e.target === e.currentTarget && onClose()}>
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
        {entry.status === 'failed' && entry.lastError && (
          <p className="status-error">{entry.lastError}</p>
        )}
        {error && <p className="status-error">{error}</p>}

        <form onSubmit={handleSave} className="stacked-form">
          <label>
            Title
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Bill title"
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
            />
          </label>

          {!group?.is_personal && paidByOptions.length > 0 && (
            <label>
              Paid by
              <select value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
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
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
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
            <input type="date" value={dateValue} onChange={(e) => setDateValue(e.target.value)} />
          </label>

          <label>
            Note
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Add a note…"
            />
          </label>

          {!group?.is_personal && hasAmount && activeMembers.length > 0 && (
            <div className="detail-row">
              <span className="detail-row-label">Split with</span>
              <BuyerPicker
                members={activeMembers}
                selectedIds={buyerIds}
                onToggle={toggleBuyer}
                onOnly={onlyBuyer}
              />
            </div>
          )}

          <div className="draft-sheet-actions">
            <button type="button" className="btn-danger" onClick={handleDiscard} disabled={saving}>
              Discard
            </button>
            <div className="draft-sheet-actions-right">
              <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={saving || !title.trim()}>
                {saving ? 'Saving…' : 'Save draft'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
