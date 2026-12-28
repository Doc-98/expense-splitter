import { useCallback, useEffect, useState } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { fetchAllGroupMembers } from '../lib/members'
import { fetchAllRows } from '../lib/fetchAllRows'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { groupItemsByDate } from '../lib/dateGroups'
import { useSwipeToDelete } from '../lib/useSwipeToDelete'
import { usePageArrived } from '../lib/usePageArrived'
import { isNotFoundError } from '../lib/notFound'
import { useCoalescedRunner } from '../lib/coalescedRunner'
import { useResync, resyncOnRejoin } from '../lib/realtimeResync'
import { groupViewCache } from '../lib/groupViewCache'
import { groupHistoryCache } from '../lib/groupHistoryCache'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import {
  discardOutboxDraft,
  retryOutboxDraft,
  subscribeOutboxSynced,
  syncOutboxForUser,
  useOutboxStatus,
} from '../lib/offlineOutbox'
import BackButton from '../components/BackButton'
import Pagination from '../components/Pagination'
import { LoadingState, SkeletonRows } from '../components/Skeleton'
import EmptyState from '../components/EmptyState'
import { DangerIcon, OfflineIcon, SettleIcon } from '../components/icons'
import ConfirmSheet from '../components/ConfirmSheet'
import { useConfirm } from '../lib/useConfirm'

const PAGE_SIZE = 15

// Every payment ever recorded in the group, its own page now instead of a
// collapsed <details> at the bottom of the group page — reuses the bill
// list's own card + swipe-to-delete + month/day-divider shape (GroupView.jsx)
// rather than inventing a second list style, but stays clearly its own
// thing by content, not chrome: no ⋮ menu (there's nothing here to select,
// share, or rename), and the status line under the amount says "You paid"/
// "You received" — the same balance-positive/negative colors a bill row's
// "You lent"/"You borrowed" already uses — instead of a bill's own note.
export default function History() {
  usePageArrived()
  const { groupId } = useParams()
  const navigate = useNavigate()
  const { user, session } = useAuth()
  const { isOnline } = useOnlineStatus()
  const canSync = Boolean(isOnline && !session?.isOfflineFallback)
  const { format } = useCurrency()
  const { confirm, sheetProps: confirmSheet } = useConfirm()
  const [busyDraftId, setBusyDraftId] = useState(null)

  const cachedHistory = groupHistoryCache.get(groupId)
  const cachedGroupView = groupViewCache.get(groupId)
  const [group, setGroup] = useState(cachedHistory?.group ?? cachedGroupView?.group ?? null)
  const [allMembers, setAllMembers] = useState(cachedHistory?.allMembers ?? cachedGroupView?.allMembers ?? [])
  const [payments, setPayments] = useState(cachedHistory?.payments ?? null) // null = still loading
  const [page, setPage] = useState(0)
  const [error, setError] = useState(null)
  const groupOutbox = useOutboxStatus(groupId)
  const draftPayments = groupOutbox.entries.filter((e) => e.type === 'create_payment')

  const myParticipantId = allMembers.find((m) => m.userId === user.id)?.id
  const nameOf = (id) => allMembers.find((m) => m.id === id)?.name || 'Someone'

  const loadGroup = useCallback(async () => {
    const { data, error: groupError } = await supabase.from('groups').select('*').eq('id', groupId).single()
    if (groupError) {
      if (isNotFoundError(groupError)) {
        navigate('/', { state: { notice: 'This group is no longer available.' } })
        return
      }
      setError(`Couldn't load this group: ${loadErrorMessage(groupError)}`)
      return
    }
    setGroup(data)
  }, [groupId, navigate])

  const loadMembers = useCallback(async () => {
    try {
      setAllMembers(await fetchAllGroupMembers(groupId))
    } catch (err) {
      setError(`Couldn't load this group's members: ${loadErrorMessage(err)}`)
    }
  }, [groupId])

  const loadPayments = useCallback(async () => {
    try {
      const data = await fetchAllRows(() =>
        supabase
          .from('payments')
          .select('id, from_member, to_member, amount, created_at', { count: 'exact' })
          .eq('group_id', groupId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
      )
      setPayments(data)
      setError(null)
    } catch (err) {
      setError(`Couldn't load payment history: ${loadErrorMessage(err)}`)
    }
  }, [groupId])

  const paymentsRunner = useCoalescedRunner(loadPayments)
  const membersRunner = useCoalescedRunner(loadMembers)
  // Catches whatever realtime didn't deliver — see realtimeResync.js.
  const resync = useCallback(() => {
    if (!isOnline) return
    paymentsRunner.schedule()
    membersRunner.schedule()
  }, [isOnline, paymentsRunner, membersRunner])
  useResync(resync)

  useEffect(() => {
    return subscribeOutboxSynced((syncedGroupIds) => {
      if (syncedGroupIds.includes(groupId)) paymentsRunner.now()
    })
  }, [groupId, paymentsRunner])

  useEffect(() => {
    if (!isOnline || !group || payments === null) return
    if (group.id !== groupId) return
    groupHistoryCache.set(groupId, { group, allMembers, payments })
  }, [isOnline, groupId, group, allMembers, payments])

  useEffect(() => {
    if (!isOnline) {
      if (!groupHistoryCache.get(groupId)) {
        setError("You're offline and payment history isn't saved on this device yet. Reconnect to load it.")
        setPayments([])
      }
      return
    }
    loadGroup()
    membersRunner.now()
    paymentsRunner.now()

    const groupFilter = `group_id=eq.${groupId}`
    const channel = supabase
      .channel(`history-${groupId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments', filter: groupFilter }, () =>
        paymentsRunner.schedule()
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_members', filter: groupFilter }, () =>
        membersRunner.schedule()
      )
      .subscribe(resyncOnRejoin(resync))

    return () => supabase.removeChannel(channel)
  }, [groupId, isOnline, loadGroup, membersRunner, paymentsRunner, resync])

  // Clamp same as the bill list's own — deleting enough payments off the
  // last page (or an Undo right at the boundary) can otherwise leave `page`
  // pointing past the new last page.
  useEffect(() => {
    if (!payments) return
    const maxPage = Math.max(0, Math.ceil(payments.length / PAGE_SIZE) - 1)
    if (page > maxPage) setPage(maxPage)
  }, [payments, page])

  // Same confirm-before-delete GroupView.jsx's own deletePayment always
  // had — the swipe-then-tap reveal is the "are you sure enough to even
  // reach for the button" step, not a replacement for actually asking.
  async function undoPayment(payment) {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    const confirmed = await confirm({
      title: 'Undo this payment?',
      body: 'It comes off the history, and balances go back to what they were before it.',
      confirmLabel: 'Undo payment',
    })
    if (!confirmed) return
    setError(null)
    const { error: deleteError } = await supabase.from('payments').delete().eq('id', payment.id)
    if (deleteError) {
      setError(deleteError.message)
      return
    }
    paymentsRunner.now()
  }

  async function retryDraftPayment(draft) {
    if (draft.status === 'syncing' || busyDraftId === draft.id) return
    setBusyDraftId(draft.id)
    try {
      const res = await retryOutboxDraft(draft.userId, draft.id)
      if (res.ok && canSync) {
        await syncOutboxForUser(draft.userId, supabase, { force: true })
      }
    } finally {
      setBusyDraftId(null)
    }
  }

  async function discardDraftPayment(draft) {
    if (draft.status === 'syncing' || busyDraftId === draft.id) return
    const confirmed = await confirm({
      title: 'Discard offline payment draft?',
      body: "This permanently removes the unsynced payment draft from this device. It won't be saved to the group.",
      confirmLabel: 'Discard draft',
    })
    if (!confirmed) return
    setBusyDraftId(draft.id)
    try {
      await discardOutboxDraft(draft.userId, draft.id)
    } finally {
      setBusyDraftId(null)
    }
  }

  const { bind: bindSwipe } = useSwipeToDelete()

  const visiblePayments = (payments || []).slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const dayGroups = groupItemsByDate(visiblePayments)

  return (
    <div className="page">
      <header className="page-header">
        <BackButton page="history" to={`/groups/${groupId}`} label={group?.name || 'Group'} />
        <h1 data-fly="history.title">History</h1>
      </header>

      {error && <p className="status-error">{error}</p>}

      {draftPayments.length > 0 && (
        <section className="draft-section" aria-label="Pending offline payments">
          <div className="draft-section-heading">Offline drafts ({draftPayments.length})</div>
          <ul className="sync-queue-list">
            {draftPayments.map((draft) => {
              const p = draft.payload || {}
              const iPaid = p.fromMember === myParticipantId
              const iReceived = p.toMember === myParticipantId
              const title = iPaid
                ? nameOf(p.toMember)
                : iReceived
                  ? nameOf(p.fromMember)
                  : `${nameOf(p.fromMember)} → ${nameOf(p.toMember)}`
              const isFailed = draft.status === 'failed'
              const isSyncing = draft.status === 'syncing'
              const isBusy = isSyncing || busyDraftId === draft.id
              return (
                <li key={draft.id} className={`sync-queue-card ${isFailed ? 'is-failed' : ''}`}>
                  <div className="sync-queue-card-top">
                    <div className="sync-queue-card-main">
                      <span className="sync-queue-card-title">{title}</span>
                      <span className="draft-row-meta">
                        <span
                          className={`draft-badge ${
                            isFailed
                              ? 'draft-badge-failed'
                              : isSyncing
                                ? 'draft-badge-syncing'
                                : 'draft-badge-pending'
                          }`}
                        >
                          {isFailed ? (
                            <>
                              <DangerIcon size={14} aria-hidden="true" />
                              Needs attention
                            </>
                          ) : isSyncing ? (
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
                      </span>
                    </div>
                    <span className="bill-row-right">
                      <span className="bill-amount-block">
                        <span className="mono bill-amount-total">{format(p.amount)}</span>
                        {iPaid && <span className="bill-amount-status balance-negative">You paid</span>}
                        {iReceived && <span className="bill-amount-status balance-positive">You received</span>}
                      </span>
                    </span>
                  </div>
                  {isFailed && draft.lastError && (
                    <p className="status-error sync-queue-error">{draft.lastError}</p>
                  )}
                  <div className="sync-queue-actions">
                    {isFailed && (
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={isBusy}
                        onClick={() => retryDraftPayment(draft)}
                      >
                        Retry
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={isBusy}
                      onClick={() => discardDraftPayment(draft)}
                    >
                      Discard
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {payments === null ? (
        <LoadingState label="Loading payments…">
          <SkeletonRows count={3} withNote withAmount />
        </LoadingState>
      ) : payments.length === 0 && draftPayments.length === 0 ? (
        <EmptyState
          icon={SettleIcon}
          title="No payments yet"
          action={
            <Link to={`/groups/${groupId}/settle-up`} className="btn-secondary">
              Settle up
            </Link>
          }
        >
          When someone pays someone back, it shows up here.
        </EmptyState>
      ) : (
        <div className="bill-groups">
          {dayGroups.map((monthGroup) => (
            <div key={monthGroup.key} className="bill-month-group">
              <h3 className="bill-month-divider">{monthGroup.label}</h3>
              {monthGroup.days.map((dayGroup) => (
                <div key={dayGroup.key}>
                  <div className="bill-day-divider">{dayGroup.label}</div>
                  <ul className="card-list">
                    {dayGroup.items.map((payment) => {
                      const iPaid = payment.from_member === myParticipantId
                      const iReceived = payment.to_member === myParticipantId
                      const title = iPaid
                        ? nameOf(payment.to_member)
                        : iReceived
                          ? nameOf(payment.from_member)
                          : `${nameOf(payment.from_member)} → ${nameOf(payment.to_member)}`
                      const swipe = isOnline ? bindSwipe(payment.id, () => undoPayment(payment)) : { row: {}, deleteButton: { disabled: true } }
                      return (
                        <li key={payment.id} className="bill-list-item">
                          <div className="bill-row-outer">
                            <div className="bill-row-shell">
                              <button type="button" className="item-row-delete-action" {...swipe.deleteButton}>
                                Undo
                              </button>
                              <div className="card-list-item" {...swipe.row}>
                                <span className="card-list-item-main">
                                  <span className="card-list-item-title">{title}</span>
                                </span>
                                <span className="bill-row-right">
                                  <span className="bill-amount-block">
                                    <span className="mono bill-amount-total">{format(payment.amount)}</span>
                                    {iPaid && (
                                      <span className="bill-amount-status balance-negative">You paid</span>
                                    )}
                                    {iReceived && (
                                      <span className="bill-amount-status balance-positive">You received</span>
                                    )}
                                  </span>
                                </span>
                              </div>
                            </div>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      <Pagination page={page} setPage={setPage} totalItems={(payments || []).length} pageSize={PAGE_SIZE} />
      {confirmSheet && <ConfirmSheet {...confirmSheet} />}
    </div>
  )
}
