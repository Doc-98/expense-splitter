import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useConfirm } from '../lib/useConfirm'
import { useEscapeKey } from '../lib/useEscapeKey'
import { formatShortDate } from '../lib/billDate'
import { useOnlineStatus } from '../lib/onlineStatus'
import {
  discardOutboxDraft,
  retryOutboxDraft,
  syncOutboxForUser,
  useOutboxStatus,
} from '../lib/offlineOutbox'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { groupViewCache } from '../lib/groupViewCache'
import { getCachedGroupCurrency } from '../lib/groupCurrencyCache'
import { formatMoney } from '../lib/currency'
import { slideAway } from '../lib/slideAway'
import { DangerIcon, OfflineIcon } from './icons'
import ConfirmSheet from './ConfirmSheet'
import DraftBillSheet from './DraftBillSheet'

function resolveGroupMeta(groupId) {
  const cachedView = groupViewCache.get(groupId)
  const list = groupsListCache.get(GROUPS_LIST_CACHE_KEY) || []
  const fromList = list.find((g) => g.id === groupId)
  return {
    group: cachedView?.group || fromList || { id: groupId, name: 'Group', is_personal: false },
    members: cachedView?.allMembers || [],
    categories: cachedView?.categories || [],
    currencyCode: getCachedGroupCurrency(groupId) || cachedView?.group?.currency_code || fromList?.currency_code || 'EUR',
  }
}

// Inspects every queued offline draft (pending, syncing, or failed), letting
// the person retry, fix a deleted category, edit a bill draft, or discard.
export default function SyncQueueSheet({ open, onClose, groupId = null, onEditBillDraft = null }) {
  const auth = useAuth()
  const session = auth?.session ?? null
  const { isOnline } = useOnlineStatus()
  const canSync = Boolean(isOnline && !session?.isOfflineFallback)
  const { entries, pending, syncing, failed, syncNow } = useOutboxStatus(groupId)
  const { confirm, sheetProps: confirmSheet, isConfirming } = useConfirm()
  const [editingEntryId, setEditingEntryId] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [syncingAll, setSyncingAll] = useState(false)
  const panelRef = useRef(null)

  const editingEntry = editingEntryId ? entries.find((e) => e.id === editingEntryId) || null : null

  useEscapeKey(onClose, open && !editingEntry && !isConfirming)
  useEffect(() => {
    if (open && !editingEntry && !isConfirming) panelRef.current?.focus()
  }, [open, editingEntry, isConfirming])

  if (!open) return null

  const editingMeta = editingEntry ? resolveGroupMeta(editingEntry.groupId) : null

  async function handleSyncAll() {
    if (!canSync || syncingAll) return
    setSyncingAll(true)
    try {
      await syncNow({ force: true, supabaseClient: supabase })
    } finally {
      setSyncingAll(false)
    }
  }

  async function handleRetry(entry, { clearCategory = false } = {}) {
    if (entry.status === 'syncing') return
    setBusyId(entry.id)
    try {
      const res = await retryOutboxDraft(entry.userId, entry.id, { clearCategory })
      if (res.ok && canSync) {
        await syncOutboxForUser(entry.userId, supabase, { force: true })
      }
    } finally {
      setBusyId(null)
    }
  }

  async function handleDiscard(entry) {
    if (entry.status === 'syncing') return
    const isBill = entry.type === 'create_bill'
    const confirmed = await confirm({
      title: isBill ? `Discard "${entry.payload?.title || 'Untitled bill'}"?` : 'Discard offline payment draft?',
      body: "This permanently removes the unsynced draft from this device. It won't be saved to the group.",
      confirmLabel: 'Discard draft',
    })
    if (!confirmed) return
    setBusyId(entry.id)
    try {
      await discardOutboxDraft(entry.userId, entry.id)
    } finally {
      setBusyId(null)
    }
  }

  function handleEdit(entry) {
    if (entry.status === 'syncing') return
    if (typeof onEditBillDraft === 'function') {
      onEditBillDraft(entry)
      return
    }
    setEditingEntryId(entry.id)
  }

  return (
    <>
      <div className="modal-backdrop" ref={slideAway} data-own-keys onClick={(e) => e.target === e.currentTarget && !isConfirming && onClose()}>
        <div
          className="modal-panel sync-queue-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sync-queue-title"
          tabIndex={-1}
          ref={panelRef}
          style={{ outline: 'none' }}
        >
          <div className="sync-queue-header">
            <h2 id="sync-queue-title">Offline drafts</h2>
            {canSync && pending + failed > 0 && (
              <button
                type="button"
                className="btn-secondary sync-queue-sync-btn"
                onClick={handleSyncAll}
                disabled={syncingAll || syncing > 0}
              >
                {syncingAll || syncing > 0 ? 'Syncing…' : 'Sync now'}
              </button>
            )}
          </div>

          {entries.length === 0 ? (
            <p className="muted">All offline drafts have synced.</p>
          ) : (
            <ul className="sync-queue-list">
              {entries.map((entry) => {
                const meta = resolveGroupMeta(entry.groupId)
                const nameOf = (id) => meta.members.find((m) => m.id === id)?.name || 'Someone'
                const isBill = entry.type === 'create_bill'
                const title = isBill
                  ? entry.payload?.title || 'Untitled bill'
                  : `${nameOf(entry.payload?.fromMember)} → ${nameOf(entry.payload?.toMember)}`
                const amount = entry.payload?.amount
                const dateLabel = formatShortDate(entry.createdAt, { includeYear: false })
                const isBusy = busyId === entry.id || entry.status === 'syncing'

                return (
                  <li
                    key={entry.id}
                    className={`sync-queue-card ${entry.status === 'failed' ? 'is-failed' : ''}`}
                  >
                    <div className="sync-queue-card-top">
                      <div className="sync-queue-card-main">
                        <span className="sync-queue-card-title">{title}</span>
                        <span className="muted sync-queue-card-meta">
                          {meta.group.name}
                          {isBill ? ' · Bill' : ' · Payment'}
                          {dateLabel ? ` · ${dateLabel}` : ''}
                        </span>
                      </div>
                      <div className="sync-queue-card-right">
                        {amount != null ? (
                          <span className="mono sync-queue-amount">
                            {formatMoney(amount, meta.currencyCode)}
                          </span>
                        ) : (
                          <span className="muted sync-queue-amount">No amount</span>
                        )}
                        <span
                          className={`draft-badge ${
                            entry.status === 'failed'
                              ? 'draft-badge-failed'
                              : entry.status === 'syncing'
                                ? 'draft-badge-syncing'
                                : 'draft-badge-pending'
                          }`}
                        >
                          {entry.status === 'failed' ? (
                            <>
                              <DangerIcon size={14} aria-hidden="true" />
                              Needs attention
                            </>
                          ) : entry.status === 'syncing' ? (
                            <>
                              <span className="inline-spinner draft-badge-spinner" aria-hidden="true" />
                              Syncing
                            </>
                          ) : (
                            <>
                              <OfflineIcon size={14} aria-hidden="true" />
                              Pending sync
                            </>
                          )}
                        </span>
                      </div>
                    </div>

                    {entry.status === 'failed' && entry.lastError && (
                      <p className="status-error sync-queue-error">{entry.lastError}</p>
                    )}

                    <div className="sync-queue-actions">
                      {entry.status === 'failed' && entry.lastErrorCode === 'category_missing' && (
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={isBusy}
                          onClick={() => handleRetry(entry, { clearCategory: true })}
                        >
                          Save as Uncategorized & retry
                        </button>
                      )}
                      {isBill && (
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={isBusy}
                          onClick={() => handleEdit(entry)}
                        >
                          Edit
                        </button>
                      )}
                      {entry.status === 'failed' && (
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={isBusy}
                          onClick={() => handleRetry(entry)}
                        >
                          Retry
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={isBusy}
                        onClick={() => handleDiscard(entry)}
                      >
                        Discard
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>

      {editingEntry && (
        <DraftBillSheet
          entry={editingEntry}
          group={editingMeta?.group}
          members={editingMeta?.members}
          categories={editingMeta?.categories}
          onClose={() => setEditingEntryId(null)}
        />
      )}

      {confirmSheet && <ConfirmSheet {...confirmSheet} />}
    </>
  )
}
