import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { fetchAllGroupMembers } from '../lib/members'
import { fetchAllRows } from '../lib/fetchAllRows'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { focusNext } from '../lib/focusNext'
import { paymentDay, paymentsByMonth, withLeaving } from '../lib/paymentHistory'
import { getHistoryLook } from '../lib/paymentLooks'
import { describeSides } from '../lib/payments'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { sayRealBills, turnIntoBills } from '../lib/turnedBills'
import { useOpening } from '../lib/useOpening'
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
import HistoryMonths from '../components/HistoryMonths'
import HistoryRoll from '../components/HistoryRoll'
import { LoadingState, SkeletonRows } from '../components/Skeleton'
import EmptyState from '../components/EmptyState'
import { DangerIcon, OfflineIcon, SettleIcon } from '../components/icons'
import ConfirmSheet from '../components/ConfirmSheet'
import { useConfirm } from '../lib/useConfirm'

const LOOKS = { months: HistoryMonths, roll: HistoryRoll }
// How many payments to start with, and how many more each time.
const AT_ONCE = 20

// The entrance, and a payment on its way out: struck through and stamped on
// the till roll, then folded away. As long as in payments.css.
const OPENING_MS = 1200
const STRUCK_MS = 1000
const FOLD_MS = 340

// Every payment ever recorded in the group. The page loads them and undoes
// them; one of two looks shows them (Settings > Secret, lib/paymentLooks.js),
// both from the same `history`.
export default function History() {
  usePageArrived()
  const { groupId } = useParams()
  const navigate = useNavigate()
  // A bill just turned into a payment opens here on it.
  const openAt = useLocation().state?.open ?? null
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
  const [look] = useState(getHistoryLook)
  const [count, setCount] = useState(AT_ONCE)
  const [openId, setOpenId] = useState(openAt)
  // The payment just undone, while it leaves: { payment, folding }.
  const [leaving, setLeaving] = useState(null)
  // From the yes until it's gone: one at a time, so each is seen leaving.
  const [undoing, setUndoing] = useState(false)
  const pageRef = useRef(null)
  const timersRef = useRef([])
  useEffect(() => () => timersRef.current.forEach(clearTimeout), [])
  const [opening] = useOpening(true, OPENING_MS, payments !== null)
  const [error, setError] = useState(null)
  // Apart from `error`, which a refresh clears.
  const [undoError, setUndoError] = useState(null)
  const undoneRef = useRef(new Set())
  const groupOutbox = useOutboxStatus(groupId)
  const draftPayments = groupOutbox.entries.filter((e) => e.type === 'create_payment')

  const myParticipantId = allMembers.find((m) => m.userId === user.id)?.id
  const nameOf = (id, inSentence = false) => {
    if (id && id === myParticipantId) return inSentence ? 'you' : 'You'
    return allMembers.find((m) => m.id === id)?.name || 'Someone'
  }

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
    // Asked for before a payment was undone, the answer still has it.
    const undoneBefore = new Set(undoneRef.current)
    try {
      const data = await fetchAllRows(() =>
        supabase
          .from('payments')
          .select('id, from_member, to_member, amount, created_by, created_at, turned_bills(id:bill->>id, title:bill->>title, turned_by, turned_at)', { count: 'exact' })
          .eq('group_id', groupId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
      )
      setPayments(data.filter((p) => undoneBefore.has(p.id) || !undoneRef.current.has(p.id)))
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
    const kept = leaving ? payments.filter((p) => p.id !== leaving.payment.id) : payments
    groupHistoryCache.set(groupId, { group, allMembers, payments: kept })
  }, [isOnline, groupId, group, allMembers, payments, leaving])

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

  async function undoPayment(payment) {
    if (!isOnline) {
      setUndoError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    const confirmed = await confirm({
      title: 'Undo this payment?',
      body: (
        <>
          <strong className="history-asked">
            {describeSides({ from: payment.from_member, to: payment.to_member, members: allMembers, myParticipantId })}{' '}
            {format(payment.amount)}, {paymentDay(payment)}
          </strong>
          It comes off the history, and balances go back to what they were before it.
        </>
      ),
      confirmLabel: 'Undo payment',
      cancelLabel: 'Keep it',
    })
    if (!confirmed) return
    setUndoError(null)
    setUndoing(true)
    try {
      const { error: deleteError } = await supabase.from('payments').delete().eq('id', payment.id)
      if (deleteError) throw deleteError
    } catch (err) {
      setUndoError(loadErrorMessage(err))
      setUndoing(false)
      return
    }
    undoneRef.current.add(payment.id)
    takeAway(payment)
  }

  // Nothing to ask first: it can be a payment again just as easily.
  async function turnBack(payment) {
    if (!isOnline) return setUndoError(OFFLINE_READ_ONLY_MESSAGE)
    setUndoError(null)
    setUndoing(true)
    try {
      await turnIntoBills(groupId, [payment.id])
    } catch (err) {
      setUndoError(`Couldn't turn it back: ${loadErrorMessage(err)}`)
      setUndoing(false)
      return
    }
    // Without it, the bill only asks once more.
    sayRealBills(groupId, [payment.turned_bills.id]).catch((err) => console.error('Failed to remember the real bill:', err))
    undoneRef.current.add(payment.id)
    takeAway(payment)
  }

  // It's undone by now: this only shows it going.
  function takeAway(payment) {
    const finish = () => {
      setPayments((list) => list.filter((p) => p.id !== payment.id))
      setLeaving(null)
      setUndoing(false)
      setOpenId((open) => (open === payment.id ? null : open))
      paymentsRunner.now()
      focusNext(() => pageRef.current?.querySelector('h1'))
    }
    if (prefersReducedMotion()) return finish()
    const struck = look === 'roll' ? STRUCK_MS : 0
    setLeaving({ payment, folding: struck === 0 })
    if (struck) timersRef.current.push(setTimeout(() => setLeaving({ payment, folding: true }), struck))
    timersRef.current.push(setTimeout(finish, struck + FOLD_MS))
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

  const Look = LOOKS[look]
  const openIndex = (payments ?? []).findIndex((p) => p.id === openAt)
  useEffect(() => {
    if (openIndex !== -1) pageRef.current?.querySelector('.history-row[aria-expanded="true"]')?.scrollIntoView({ block: 'center' })
    // Once, when it's first here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openIndex !== -1])
  const listed = withLeaving(payments ?? [], leaving?.payment)
  const history = {
    payments: listed,
    months: paymentsByMonth(listed),
    count: Math.max(count, openIndex + 1),
    onEarlier: () => {
      const rows = () => pageRef.current?.querySelectorAll('.history-row') ?? []
      const before = rows().length
      setCount((n) => n + AT_ONCE)
      focusNext(() => [...rows()].slice(before).find((row) => !row.closest('[inert]')))
    },
    leaving,
    openId,
    onToggle: (id) => setOpenId((open) => (open === id ? null : id)),
    onUndo: undoPayment,
    onTurnBack: turnBack,
    canUndo: isOnline && !undoing,
    me: myParticipantId,
    myUserId: user.id,
    allMembers,
    groupName: group?.name ?? '',
    personOf: (id) => allMembers.find((m) => m.id === id) ?? null,
    nameOf,
    format,
    // Yours have a sign: + for what you got, - for what you gave.
    amountOf: (p) => {
      if (p.to_member === myParticipantId) return { text: `+${format(p.amount)}`, tone: 'is-in' }
      if (p.from_member === myParticipantId) return { text: `-${format(p.amount)}`, tone: '' }
      return { text: format(p.amount), tone: 'is-others' }
    },
  }

  return (
    <div ref={pageRef} className={`page history-page is-${look} ${opening ? 'is-opening' : ''}`}>
      <header className="page-header">
        <BackButton page="history" to={`/groups/${groupId}`} label={group?.name || 'Group'} />
        <h1 data-fly="history.title" tabIndex={-1}>History</h1>
      </header>

      {error && <p className="status-error">{error}</p>}
      {undoError && <p className="status-error">{undoError}</p>}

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
      ) : listed.length === 0 && draftPayments.length === 0 ? (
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
        listed.length > 0 && <Look history={history} />
      )}

      {confirmSheet && <ConfirmSheet {...confirmSheet} />}
    </div>
  )
}
