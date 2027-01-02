import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { fetchAllGroupMembers } from '../lib/members'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { round2 } from '../lib/money'
import { parseAmount } from '../lib/parseNumber'
import { getPaymentLook } from '../lib/paymentLooks'
import { RING_MOST_PEOPLE } from '../lib/paymentRing'
import { isNotFoundError } from '../lib/notFound'
import { groupViewCache } from '../lib/groupViewCache'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { enqueuePaymentDraft } from '../lib/offlineOutbox'
import { fetchGroupSettlement } from '../lib/groupBalances'
import {
  balancesFromDebts,
  debtBetween,
  defaultPaymentSides,
  describePayment,
  describeSides,
  paymentCandidates,
  paymentNote,
} from '../lib/payments'
import { useCurrency } from '../context/CurrencyContext'
import { centreOf, useInk } from '../context/InkContext'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { useReturnWithNotice } from '../lib/pageTrail'
import { useOpening } from '../lib/useOpening'
import { usePageArrived } from '../lib/usePageArrived'
import UnfinishedNote from '../components/UnfinishedNote'
import BackButton from '../components/BackButton'
import PaymentCircle from '../components/PaymentCircle'
import PaymentFaces from '../components/PaymentFaces'
import PaymentPersonDrawer from '../components/PaymentPersonDrawer'
import PaymentSlip from '../components/PaymentSlip'
import { OfflineIcon } from '../components/icons'

const LOOKS = { faces: PaymentFaces, slip: PaymentSlip, circle: PaymentCircle }

// The entrance, the digits rolling after "All of it", and the money crossing
// over (or the stamp) before the ink: as long as in payments.css.
const OPENING_MS = 1200
const FILL_MS = 850
const SENT_MS = 1000

const amountText = (amount) => (Number.isInteger(amount) ? String(amount) : amount.toFixed(2))

// Who paid whom, and how much. The page keeps the payment and saves it; one of
// three looks shows it (Settings > Secret, lib/paymentLooks.js), all from the
// same `form`.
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
  // Online, nobody is suggested from the saved copy of the members: somebody
  // new wouldn't be in it, and the one person you owe would be left blank.
  const [membersAsked, setMembersAsked] = useState(false)
  // Null until the first of these, which settles both sides for good: the
  // balances arrive and suggest them (see defaultPaymentSides), you pick
  // someone, or you type an amount. Later answers never change who you're
  // about to pay.
  const [picked, setPicked] = useState(null)
  const myParticipantId = allMembers.find((m) => m.userId && m.userId === user?.id)?.id
  if (!picked && settlement && myParticipantId && (membersAsked || !isOnline)) {
    setPicked(defaultPaymentSides({ settlement, members: allMembers, myParticipantId }))
  }
  const { from, to } = picked ?? { from: '', to: '' }
  const noteRef = useRef(null)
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
  // Saved, and the look is showing it.
  const [sent, setSent] = useState(false)
  const [chosenLook] = useState(getPaymentLook)
  const [opening] = useOpening(true, OPENING_MS)
  // Which side's drawer is open, and the amount rolling to all that's owed.
  const [asking, setAsking] = useState(null)
  const [fill, setFill] = useState(null)
  const timersRef = useRef([])
  useEffect(() => () => timersRef.current.forEach(clearTimeout), [])
  const later = (run, ms) => timersRef.current.push(setTimeout(run, ms))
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
    } finally {
      setMembersAsked(true)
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

  // Whoever is already on the other side swaps with who was here.
  function pick(side, id) {
    const other = side === 'from' ? 'to' : 'from'
    const now = { from, to }
    if (now[side] === id) return
    setPicked({ ...now, [side]: id, ...(now[other] === id && { [other]: now[side] }) })
  }

  function changeAmount(next) {
    setFill(null)
    setAmount(next)
    if (!picked) setPicked({ from, to })
  }

  // To the cent, as it's saved.
  const typed = parseAmount(amount)
  const value = Number.isFinite(typed) ? round2(typed) : NaN
  const canDraftOffline = Boolean(user?.id && allMembers.length >= 2)
  const formDisabled = !isOnline && !canDraftOffline

  // The money goes across, then the same ink as a saved bill, then the group
  // page.
  function showSaved(amt, notice, caption) {
    // Gone back already while it was saving: stay where they are now.
    if (!openRef.current) return
    const finish = () =>
      spill({
        from: centreOf(saveRef.current),
        title: describeSides({ from, to, members: allMembers, myParticipantId }),
        amount: format(amt),
        caption,
        onCovered: () => openRef.current && returnWithNotice(`/groups/${groupId}`, notice),
      })
    if (prefersReducedMotion()) return finish()
    setSent(true)
    later(finish, SENT_MS)
  }

  async function submit(e) {
    e.preventDefault()
    if (!isOnline && !canDraftOffline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    const amt = value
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

  const nameOf = (id, inSentence = false) => {
    if (id && id === myParticipantId) return inSentence ? 'you' : 'You'
    return allMembers.find((m) => m.id === id)?.name || 'Someone'
  }
  const owed = debtBetween(settlement, from, to)
  const balances = useMemo(() => balancesFromDebts(settlement), [settlement])
  const balanceOf = (id) => (balances && id ? (balances[id] ?? 0) : null)
  const balance = balanceOf(from)
  const canSubmit = !formDisabled && from && to && from !== to && value > 0 && !submitting
  // Past that, a ring has no room for the names.
  const look = chosenLook === 'circle' && people.length > RING_MOST_PEOPLE ? 'faces' : chosenLook
  const Look = LOOKS[look]

  const form = {
    from,
    to,
    me: myParticipantId ?? null,
    groupName: group?.name ?? '',
    people,
    personOf: (id) => allMembers.find((m) => m.id === id) ?? null,
    nameOf,
    format,
    settlement,
    balance,
    balanceOf,
    owed,
    amount,
    value,
    fill,
    sent,
    noteRef,
    note: paymentNote({ balance, amount: value, name: nameOf(from), isMe: from === myParticipantId, format }),
    candidates: paymentCandidates({ settlement, people, from, to }),
    canShowPast: hasPast && !showPast,
    onShowPast: () => setShowPast(true),
    onAsk: setAsking,
    onSwap: () => setPicked({ from: to, to: from }),
    onPeople: (nextFrom, nextTo) => setPicked({ from: nextFrom, to: nextTo }),
    onAmount: changeAmount,
    // These buttons go away once used: the keyboard keeps its place, so the
    // next Tab goes on from there.
    onCandidate: (debt) => {
      setPicked({ from: debt.from, to: debt.to })
      changeAmount(amountText(debt.amount))
      requestAnimationFrame(() => noteRef.current?.focus({ preventScroll: true }))
    },
    onTakeAll: () => {
      changeAmount(amountText(owed))
      if (!prefersReducedMotion()) {
        setFill({ from: format(value > 0 ? value : 0), to: format(owed) })
        later(() => setFill(null), FILL_MS)
      }
      noteRef.current?.focus({ preventScroll: true })
    },
  }

  let saveLabel = value > 0 && from && to ? `Record ${format(value)}` : 'Record payment'
  if (!isOnline && canDraftOffline) saveLabel = 'Save payment draft'
  if (submitting) saveLabel = isOnline ? 'Recording…' : 'Saving draft…'

  return (
    <div className={`page record-page is-${look} ${opening ? 'is-opening' : ''} ${sent ? 'is-sent' : ''}`}>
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

      <UnfinishedNote groupId={groupId} />
      <form onSubmit={submit} className="pay-form">
        <fieldset disabled={formDisabled || submitting}>
          <Look form={form} />
        </fieldset>
        <div className="save-bar">
          <button ref={saveRef} type="submit" className="btn-primary" data-fly="record.button" disabled={!canSubmit}>
            {saveLabel}
          </button>
        </div>
      </form>

      {asking && (
        <PaymentPersonDrawer side={asking} form={form} onPick={(id) => pick(asking, id)} onClose={() => setAsking(null)} />
      )}
    </div>
  )
}
