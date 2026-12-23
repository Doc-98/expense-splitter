import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { fetchAllGroupMembers } from '../lib/members'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { groupViewCache } from '../lib/groupViewCache'
import { fetchGroupSettlement } from '../lib/groupBalances'
import { describePayment } from '../lib/payments'
import { isNotFoundError } from '../lib/notFound'
import { useCoalescedRunner } from '../lib/coalescedRunner'
import { useResync, resyncOnRejoin } from '../lib/realtimeResync'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import BackButton from '../components/BackButton'
import { LoadingState, SkeletonRows } from '../components/Skeleton'
import EmptyState from '../components/EmptyState'
import ConfirmedStatus from '../components/ConfirmedStatus'
import { CheckIcon } from '../components/icons'

const debtKey = (from, to) => `${from}>${to}`

// Every debt in the group, full stop — GroupView.jsx's own balance summary
// (right under the title) only ever shows the lines that involve you; this
// is the "no, really, everything" page that button opens, replacing the
// "Settle up" list that used to live inline on the group page itself (now
// redundant with that summary). Yours come first, unmissable; everyone
// else's sit collapsed underneath — still visible and still settleable
// (point 5 in this round's brief: any member can register any payment, on
// the honor system, same as this app already trusted the Record-a-payment
// form on the group page to do), just not competing for attention with the
// debts that are actually yours.
export default function SettleUp() {
  const { groupId } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const { format } = useCurrency()

  // Seeded from the same cache GroupView.jsx itself paints from on a
  // revisit — a real group is essentially never opened without going
  // through that page first, so there's almost always something here
  // already; load() below always runs anyway, so a stale seed is never
  // shown for longer than one fetch.
  const cached = groupViewCache.get(groupId)
  const [group, setGroup] = useState(cached?.group ?? null)
  const [allMembers, setAllMembers] = useState(cached?.allMembers ?? [])
  const [settlement, setSettlement] = useState(cached?.settlement ?? null)
  const [error, setError] = useState(null)
  // Kept separate from `error` above — loadGroup() and load() both fire
  // from the same mount effect and run concurrently, so sharing one error
  // state meant a successful balances load (which always clears `error`
  // on success) could silently wipe out a failed group load's message the
  // moment it finished, whichever order the two happened to settle in.
  const [groupError, setGroupError] = useState(null)

  // Debts being marked paid, "from>to" -> 'saving' | 'saved'. A row can't be
  // tapped again while its payment is saving, and once saved it's hidden
  // until balances fetched *after* the payment arrive: until then the list
  // still shows the old debt, and a second tap would record it twice. A ref
  // as well as state because two taps can land before a re-render.
  const paidRef = useRef(new Map())
  const [paid, setPaid] = useState(() => new Map())
  const [confirmation, setConfirmation] = useState(null)
  function updatePaid(change) {
    change(paidRef.current)
    setPaid(new Map(paidRef.current))
  }

  const nameOf = (id) => allMembers.find((m) => m.id === id)?.name || 'Someone'
  const myParticipantId = allMembers.find((m) => m.userId === user.id)?.id

  const loadGroup = useCallback(async () => {
    const { data, error: groupErr } = await supabase.from('groups').select('*').eq('id', groupId).single()
    if (groupErr) {
      if (isNotFoundError(groupErr)) {
        navigate('/', { state: { notice: 'This group is no longer available.' } })
        return
      }
      setGroupError(`Couldn't load this group: ${loadErrorMessage(groupErr)}`)
      return
    }
    setGroupError(null)
    setGroup(data)
  }, [groupId, navigate])

  // The group's simplified debt list, computed server-side (see
  // fetchGroupSettlement/get_group_balances) — same source GroupView.jsx's
  // own balance summary uses, so the two pages can never quietly disagree
  // about who owes whom. Members are fetched alongside rather than left to
  // the cached seed alone, since Mark paid below can be the very first
  // thing that adds someone new to this group's balance.
  const load = useCallback(async () => {
    // Only payments saved before this fetch began are in what it returns.
    const includedInThisLoad = [...paidRef.current].filter(([, state]) => state === 'saved').map(([key]) => key)
    try {
      const [membersData, settlementData] = await Promise.all([
        fetchAllGroupMembers(groupId),
        fetchGroupSettlement(supabase, groupId),
      ])
      setAllMembers(membersData)
      setSettlement(settlementData)
      if (includedInThisLoad.length > 0) {
        for (const key of includedInThisLoad) paidRef.current.delete(key)
        setPaid(new Map(paidRef.current))
      }
      setError(null)
    } catch (err) {
      setError(`Couldn't load balances: ${loadErrorMessage(err)}`)
    }
  }, [groupId])

  const loadRunner = useCoalescedRunner(load)
  // Catches whatever realtime didn't deliver — see realtimeResync.js.
  const resync = useCallback(() => {
    if (!isOnline) return
    loadRunner.schedule()
  }, [isOnline, loadRunner])
  useResync(resync)

  useEffect(() => {
    if (!isOnline) {
      if (!groupViewCache.get(groupId)) {
        setError("You're offline and this group's balances aren't saved on this device yet. Reconnect to load them.")
        setSettlement([])
      }
      return
    }
    loadGroup()
    loadRunner.now()

    // Mirrors GroupView.jsx's own realtime subscription, scoped to just
    // what this page actually shows — any bill/item/share/payment change
    // can shift the simplified debt list, and a member change can rename
    // who a row's talking about. Filtered to this group the same way
    // GroupView.jsx's own does; see that file's identical comment for why
    // items/item_shares stay unfiltered. Scheduled, not called directly —
    // see coalescedRunner.js.
    const groupFilter = `group_id=eq.${groupId}`
    const reload = () => loadRunner.schedule()
    const channel = supabase
      .channel(`settle-up-${groupId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bills', filter: groupFilter }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'item_shares' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments', filter: groupFilter }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_members', filter: groupFilter }, reload)
      .subscribe(resyncOnRejoin(resync))

    return () => supabase.removeChannel(channel)
  }, [groupId, isOnline, loadGroup, loadRunner, resync])

  // Recording a payment settles it the same way GroupView.jsx's own
  // Record-a-payment form does (a plain insert — the RLS policy is what
  // actually decides who's allowed to, not this button), for either your
  // own debts or someone else's "Other debts" row. No confirm step: same
  // as marking a debt paid always has been in this app, and undoing it is
  // one tap away in the group page's own Payment history.
  async function markPaid(fromMemberId, toMemberId, amount) {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    const key = debtKey(fromMemberId, toMemberId)
    if (paidRef.current.has(key)) return
    updatePaid((map) => map.set(key, 'saving'))
    setError(null)
    setConfirmation(null)
    const { error: paymentError } = await supabase
      .from('payments')
      .insert({
        group_id: groupId,
        from_member: fromMemberId,
        to_member: toMemberId,
        amount,
        created_by: user.id,
      })
      // Anything thrown counts as a failed save too, or the row would stay
      // locked with no message.
      .then((result) => result, (err) => ({ error: err }))
    if (paymentError) {
      updatePaid((map) => map.delete(key))
      setError(loadErrorMessage(paymentError))
      return
    }
    updatePaid((map) => map.set(key, 'saved'))
    // The saved copy this page paints from first, too: leaving and coming
    // straight back mustn't offer the same debt again.
    const saved = groupViewCache.get(groupId)
    if (saved?.settlement) {
      groupViewCache.set(groupId, {
        ...saved,
        settlement: saved.settlement.filter((t) => debtKey(t.from, t.to) !== key),
      })
    }
    const paidText = describePayment({
      from: fromMemberId,
      to: toMemberId,
      amount,
      members: allMembers,
      myParticipantId,
      format,
    })
    setConfirmation(`Payment recorded. ${paidText}`)
    loadRunner.now()
  }

  const openDebts = (settlement || []).filter((t) => paid.get(debtKey(t.from, t.to)) !== 'saved')
  const isSaving = (t) => paid.has(debtKey(t.from, t.to))
  const mine = openDebts.filter((t) => t.from === myParticipantId || t.to === myParticipantId)
  const others = openDebts.filter((t) => t.from !== myParticipantId && t.to !== myParticipantId)

  return (
    <div className="page">
      <header className="page-header">
        <BackButton to={`/groups/${groupId}`} label={group?.name || 'Group'} />
        <h1>Settle up</h1>
      </header>

      {groupError && <p className="status-error">{groupError}</p>}
      {error && <p className="status-error">{error}</p>}
      {confirmation && <ConfirmedStatus>{confirmation}</ConfirmedStatus>}

      {settlement === null ? (
        <LoadingState label="Loading balances…">
          <SkeletonRows count={3} />
        </LoadingState>
      ) : openDebts.length === 0 ? (
        <EmptyState
          icon={CheckIcon}
          title="Everyone's even"
          action={
            <Link to={`/groups/${groupId}`} className="btn-secondary">
              Back to the group
            </Link>
          }
        >
          {group?.name ? `Nobody in ${group.name} owes anyone anything.` : 'Nobody here owes anyone anything.'}
        </EmptyState>
      ) : (
        <>
          {mine.length > 0 ? (
            <ul className="settlement-list settle-your-debts">
              {mine.map((t) => {
                const iOwe = t.from === myParticipantId
                const colorClass = iOwe ? 'balance-negative' : 'balance-positive'
                return (
                  <li key={debtKey(t.from, t.to)}>
                    <span className={`debtor ${colorClass}`}>{iOwe ? 'You' : nameOf(t.from)}</span>
                    <span className={`settlement-verb ${colorClass}`}>{iOwe ? 'owe' : 'owes'}</span>
                    <span className={`creditor ${colorClass}`}>{iOwe ? nameOf(t.to) : 'you'}</span>
                    <span className="settlement-action">
                      <span className={`mono amount ${colorClass}`}>{format(t.amount)}</span>
                      <button
                        type="button"
                        className="btn-secondary mark-paid-btn"
                        disabled={!isOnline || isSaving(t)}
                        onClick={() => markPaid(t.from, t.to, t.amount)}
                      >
                        Mark paid
                      </button>
                    </span>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="muted settle-your-debts">You're all settled up in this group.</p>
          )}

          {others.length > 0 && (
            <details className="other-debts">
              <summary>
                Other debts in this group ({others.length})
              </summary>
              <ul className="settlement-list">
                {others.map((t) => (
                  <li key={debtKey(t.from, t.to)}>
                    <span className="debtor">{nameOf(t.from)}</span>
                    <span className="settlement-verb">owes</span>
                    <span className="creditor">{nameOf(t.to)}</span>
                    <span className="settlement-action">
                      <span className="mono amount">{format(t.amount)}</span>
                      <button
                        type="button"
                        className="btn-secondary mark-paid-btn"
                        disabled={!isOnline || isSaving(t)}
                        onClick={() => markPaid(t.from, t.to, t.amount)}
                      >
                        Mark paid
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  )
}
