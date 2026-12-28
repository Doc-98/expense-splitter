import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { fetchAllGroupMembers } from '../lib/members'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { parseNumber } from '../lib/parseNumber'
import { getGroupViewPreferences } from '../lib/groupViewPreferences'
import { isNotFoundError } from '../lib/notFound'
import { groupViewCache } from '../lib/groupViewCache'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { enqueuePaymentDraft } from '../lib/offlineOutbox'
import { fetchGroupSettlement } from '../lib/groupBalances'
import { debtBetween, defaultPaymentSides, describePayment, describeSides } from '../lib/payments'
import { useCurrency } from '../context/CurrencyContext'
import { centreOf, useInk } from '../context/InkContext'
import AvatarGlyph from '../components/AvatarGlyph'
import { useReturnWithNotice } from '../lib/pageTrail'
import { usePageArrived } from '../lib/usePageArrived'
import BackButton from '../components/BackButton'
import { OfflineIcon } from '../components/icons'

// Its own page now (Settle Up and History both made the same move already
// this round) instead of a form wedged at the bottom of the group page.
// Settings > Layout's own "Record a payment layout" toggle picks which of
// the two field layouts below actually render — see AvatarField — read
// fresh on mount (a plain useState(getter), same as every other per-device
// preference in this app; nothing here needs it to update live while this
// page is already open).
// An avatar's name, marked when they've left — the dashed "former" circle
// alone doesn't say why it looks different.
function pastLabel(m) {
  return m.active ? m.name : `${m.name} (left)`
}

export default function RecordPayment() {
  usePageArrived()
  const { groupId } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const { format } = useCurrency()

  const cached = groupViewCache.get(groupId)
  const [group, setGroup] = useState(cached?.group ?? null)
  const [allMembers, setAllMembers] = useState(cached?.allMembers ?? [])
  // Who owes whom, only to suggest who's paying and how much — the form
  // works the same without it. The copy saved on this device is only used
  // offline: online it can be out of date (a debt just settled on Settle
  // up), and what's suggested must never change once it's on screen.
  const [settlement, setSettlement] = useState(isOnline ? null : (cached?.settlement ?? null))
  // Null until the first of these, which settles both sides for good: the
  // balances arrive and suggest them (see defaultPaymentSides), you pick
  // someone, or you type an amount. Later answers never change who you're
  // about to pay.
  const [picked, setPicked] = useState(null)
  const myParticipantId = allMembers.find((m) => m.userId && m.userId === user?.id)?.id
  if (!picked && settlement && myParticipantId) {
    setPicked(defaultPaymentSides({ settlement, members: allMembers, myParticipantId }))
  }
  const { from, to } = picked ?? { from: '', to: '' }
  const owedRef = useRef(null)
  const [amount, setAmount] = useState('')
  const [error, setError] = useState(null)
  const submittingRef = useRef(false)
  const saveRef = useRef(null)
  const { spill } = useInk()
  const returnWithNotice = useReturnWithNotice()
  const openRef = useRef(true)
  useEffect(() => {
    openRef.current = true
    return () => {
      openRef.current = false
    }
  }, [])
  const [submitting, setSubmitting] = useState(false)
  const [layout] = useState(() => getGroupViewPreferences().paymentFormLayout)
  // Current members only by default; people who've left (members and
  // archived guests alike) are one tick away, for settling up with someone
  // after they've gone.
  const [showPast, setShowPast] = useState(false)
  const hasPast = allMembers.some((m) => !m.active)
  const people = showPast ? allMembers : allMembers.filter((m) => m.active)

  const loadGroup = useCallback(async () => {
    const { data, error: groupError } = await supabase.from('groups').select('*').eq('id', groupId).single()
    if (groupError) {
      // Already gone (deleted from its own Danger Zone, elsewhere, while
      // this page was open) — bounce back rather than leave this form
      // sitting open against a group that no longer exists.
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

  useEffect(() => {
    if (!isOnline) return
    loadGroup()
    loadMembers()
    let cancelled = false
    fetchGroupSettlement(supabase, groupId)
      .then((debts) => {
        if (!cancelled) setSettlement(debts)
      })
      // Only a suggestion is lost, so there's nothing to tell anyone.
      .catch((err) => console.error('Failed to load balances for the payment form:', err))
    return () => {
      cancelled = true
    }
  }, [isOnline, groupId, loadGroup, loadMembers])

  // Picking someone on one side who's already picked on the other clears
  // the other side instead of letting the same person sit in both at
  // once — the dropdown layout already ruled this out structurally (see
  // the disabled check below), the avatar layout needs it enforced here
  // since nothing about tapping a circle stops you reaching for the same
  // one twice.
  function pick(field, memberId) {
    if (field === 'from') setPicked({ from: memberId, to: to === memberId ? '' : to })
    else setPicked({ from: from === memberId ? '' : from, to: memberId })
  }

  function changeAmount(next) {
    setAmount(next)
    if (!picked) setPicked({ from, to })
  }

  // Hiding them again also drops a past member already picked, rather than
  // leaving someone selected who's no longer on screen.
  function toggleShowPast(show) {
    setShowPast(show)
    if (show) return
    const isPast = (id) => allMembers.some((m) => m.id === id && !m.active)
    if (isPast(from) || isPast(to)) setPicked({ from: isPast(from) ? '' : from, to: isPast(to) ? '' : to })
  }

  const canDraftOffline = Boolean(user?.id && allMembers.length >= 2)
  const formDisabled = !isOnline && !canDraftOffline

  // The same ink as a saved bill, then the group page.
  function showSaved(amt, notice, caption) {
    // Gone back already while it was saving: stay where they are now.
    if (!openRef.current) return
    spill({
      from: centreOf(saveRef.current),
      title: describeSides({ from, to, members: allMembers, myParticipantId }),
      amount: format(amt),
      caption,
      onCovered: () => openRef.current && returnWithNotice(`/groups/${groupId}`, notice),
    })
  }

  async function submit(e) {
    e.preventDefault()
    if (!isOnline && !canDraftOffline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    const amt = parseNumber(amount)
    if (!from || !to || from === to || !(amt > 0) || submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    setError(null)
    // Once saved the form stays shut, so it can't be sent twice while the ink
    // is spreading.
    let saved = false
    try {
      if (!isOnline) {
        const res = await enqueuePaymentDraft({
          userId: user.id,
          groupId,
          fromMember: from,
          toMember: to,
          amount: amt,
        })
        if (!res.ok) {
          setError(res.error)
          return
        }
        saved = true
        showSaved(amt, 'Payment saved offline — will sync when you reconnect.', 'Saved offline')
        return
      }
      const { error: paymentError } = await supabase.from('payments').insert({
        group_id: groupId,
        from_member: from,
        to_member: to,
        amount: amt,
        created_by: user.id,
      })
      if (paymentError) {
        setError(paymentError.message)
        return
      }
      const paidText = describePayment({ from, to, amount: amt, members: allMembers, myParticipantId, format })
      saved = true
      showSaved(amt, `Payment recorded. ${paidText}`)
    } finally {
      if (!saved) {
        submittingRef.current = false
        setSubmitting(false)
      }
    }
  }

  const owed = debtBetween(settlement, from, to)
  const owedText = owed === null ? '' : format(owed)
  const nameOf = (id) => allMembers.find((m) => m.id === id)?.name || 'Someone'
  const canSubmit = !formDisabled && from && to && from !== to && parseNumber(amount) > 0 && !submitting

  return (
    <div className="page">
      <header className="page-header">
        <BackButton page="record" to={`/groups/${groupId}`} label={group?.name || 'Group'} />
        <h1>Record a payment</h1>
      </header>

      {error && <p className="status-error">{error}</p>}
      {!isOnline && (
        <div className="status-offline" role="status">
          <OfflineIcon size={16} className="status-offline-icon" />
          <span>
            {canDraftOffline
              ? "You're offline — this payment will save as a draft and sync when you reconnect."
              : OFFLINE_READ_ONLY_MESSAGE}
          </span>
        </div>
      )}

      <form onSubmit={submit} className="stacked-form">
        <fieldset disabled={formDisabled} style={{ border: 'none', padding: 0, margin: 0, display: 'contents' }}>
        {layout === 'avatars' ? (
          <>
            <span className="detail-row-label">Who paid</span>
            <div className="avatar-row">
              {people.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`avatar avatar-lg ${from === m.id ? 'active' : ''} ${m.active ? '' : 'former'}`}
                  onClick={() => pick('from', m.id)}
                  disabled={to === m.id}
                  title={pastLabel(m)}
                  aria-label={pastLabel(m)}
                  aria-pressed={from === m.id}
                >
                  <AvatarGlyph iconId={m.avatarIcon} name={m.name} size={17} />
                </button>
              ))}
            </div>
            <span className="detail-row-label">Paid to</span>
            <div className="avatar-row">
              {people.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`avatar avatar-lg ${to === m.id ? 'active' : ''} ${m.active ? '' : 'former'}`}
                  onClick={() => pick('to', m.id)}
                  disabled={from === m.id}
                  title={pastLabel(m)}
                  aria-label={pastLabel(m)}
                  aria-pressed={to === m.id}
                >
                  <AvatarGlyph iconId={m.avatarIcon} name={m.name} size={17} />
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <label>
              Who paid
              <select value={from} onChange={(e) => pick('from', e.target.value)} aria-label="Who paid">
                <option value="">Who paid…</option>
                {people.map((m) => (
                  <option key={m.id} value={m.id} disabled={m.id === to}>
                    {m.name}
                    {m.isGuest ? ' (guest)' : ''}
                    {m.active ? '' : ' (left)'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Paid to
              <select value={to} onChange={(e) => pick('to', e.target.value)} aria-label="Who received it">
                <option value="">Paid to…</option>
                {people.map((m) => (
                  <option key={m.id} value={m.id} disabled={m.id === from}>
                    {m.name}
                    {m.isGuest ? ' (guest)' : ''}
                    {m.active ? '' : ' (left)'}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}

        {hasPast && (
          <label className="show-past-members">
            <input type="checkbox" checked={showPast} onChange={(e) => toggleShowPast(e.target.checked)} />
            <span>Show people who've left</span>
          </label>
        )}

        <label>
          Amount
          <input
            placeholder="0.00"
            inputMode="decimal"
            value={amount}
            onChange={(e) => changeAmount(e.target.value)}
          />
        </label>
        {owed !== null && (
          <p className="payment-owed muted" ref={owedRef} tabIndex={-1}>
            <span>
              {from === myParticipantId ? 'You owe' : `${nameOf(from)} owes`}{' '}
              {to === myParticipantId ? 'you' : nameOf(to)} <span className="mono">{owedText}</span>.
            </span>
            {parseNumber(amount) !== owed && (
              <button
                type="button"
                className="btn-link"
                onClick={() => {
                  changeAmount(Number.isInteger(owed) ? String(owed) : owed.toFixed(2))
                  // This button goes away once used: keep the keyboard's
                  // place, so the next Tab reaches Record payment.
                  owedRef.current?.focus()
                }}
              >
                Use this amount
              </button>
            )}
          </p>
        )}

        <button ref={saveRef} type="submit" className="btn-primary" data-fly="record.button" disabled={!canSubmit}>
          {submitting
            ? isOnline
              ? 'Recording…'
              : 'Saving draft…'
            : isOnline || !canDraftOffline
              ? 'Record payment'
              : 'Save payment draft'}
        </button>
        </fieldset>
      </form>
    </div>
  )
}
