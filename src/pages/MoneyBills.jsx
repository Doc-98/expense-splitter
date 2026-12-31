import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { formatShortDate } from '../lib/billDate'
import { byName, moneyBills } from '../lib/handedMoney'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { asPayments, fetchBillsAndPeople, sayRealBills, turnIntoBills, turnIntoPayments } from '../lib/turnedBills'
import { usePageArrived } from '../lib/usePageArrived'
import BackButton from '../components/BackButton'
import EmptyState from '../components/EmptyState'
import { PersonFace } from '../components/PaymentParts'
import RollingAmount from '../components/RollingAmount'
import { Card, Cap, Fold, Words } from '../components/SettingsParts'
import { LoadingState, SkeletonRows } from '../components/Skeleton'
import { ArrowRightIcon, CheckIcon, ChevronIcon, SettleIcon } from '../components/icons'

// One name leaves after the other. As long as in money.css.
const LEAVE_MS = 500
const NEXT_MS = 70
const MOST_APART = 8

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, prefersReducedMotion() ? 0 : ms))
const counted = (n, one) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`
const sumOf = (list) => list.reduce((sum, b) => sum + Math.round(b.amount * 100), 0) / 100

// Payments among your bills: money handed over that was written down as a
// bill, all on one page, to turn into payments at once. Which ones to ask
// about is moneyBills()'s; those left off are remembered as real bills.
export default function MoneyBills() {
  usePageArrived()
  const { groupId } = useParams()
  const { user } = useAuth()
  const { format, symbol } = useCurrency()
  const navigate = useNavigate()
  const { isOnline } = useOnlineStatus()

  const [members, setMembers] = useState([])
  const [asked, setAsked] = useState(null) // null = still loading
  const [on, setOn] = useState(() => new Set())
  const [openName, setOpenName] = useState(null)
  // 'choosing', 'turning', 'leaving', 'done' or 'undoing'
  const [stage, setStage] = useState('choosing')
  const [error, setError] = useState(null)
  const [reloads, setReloads] = useState(0)
  const hereRef = useRef(true)
  useEffect(() => {
    hereRef.current = true
    return () => {
      hereRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!isOnline) return
    let cancelled = false
    fetchBillsAndPeople(groupId)
      .then((here) => {
        if (cancelled) return
        const next = moneyBills(here.bills)
        setMembers(here.members)
        setAsked(next)
        setOn(new Set(byName(next).filter((g) => g.sure).flatMap((g) => g.list.map((b) => b.id))))
      })
      .catch((err) => !cancelled && setError(`Couldn't load this group's bills: ${loadErrorMessage(err)}`))
    return () => {
      cancelled = true
    }
  }, [groupId, isOnline, reloads])

  const names = useMemo(() => byName(asked ?? []), [asked])
  const picked = (asked ?? []).filter((b) => on.has(b.id))
  const rest = (asked ?? []).filter((b) => !on.has(b.id))
  // The same until something else is chosen: asked for again after an answer
  // that never came, nothing is turned twice.
  const turning = useMemo(() => asPayments((asked ?? []).filter((b) => on.has(b.id)).map((b) => b.id)), [asked, on])

  const me = members.find((m) => m.userId && m.userId === user?.id)?.id
  const personOf = (id) => members.find((m) => m.id === id) ?? null
  const nameOf = (id) => (id === me ? 'You' : personOf(id)?.name || 'Someone')
  const sides = ({ from, to }) => `${nameOf(from)} to ${to === me ? 'you' : nameOf(to)}`

  const set = (bills, turnOn) =>
    setOn((now) => {
      const next = new Set(now)
      for (const { id } of bills) next[turnOn ? 'add' : 'delete'](id)
      return next
    })

  async function turn() {
    setError(null)
    setStage('turning')
    try {
      if (picked.length > 0) await turnIntoPayments(groupId, turning)
      const remembered = sayRealBills(groupId, rest.map((b) => b.id))
      // With payments made, the worst that can happen is being asked again.
      await (picked.length > 0 ? remembered.catch((err) => console.error('Failed to remember the real bills:', err)) : remembered)
    } catch (err) {
      setStage('choosing')
      if (err.message?.includes('have changed')) {
        setError("Somebody has changed some of these meanwhile, so nothing was turned. Here's how they are now.")
        setReloads((n) => n + 1)
      } else if (err.code) setError(`Nothing was turned: ${loadErrorMessage(err)}`)
      else setError('No answer came back, so they may be payments already or not. Try again: nothing is turned twice.')
      return
    }
    setOpenName(null)
    if (picked.length > 0) {
      setStage('leaving')
      await wait(LEAVE_MS + NEXT_MS * MOST_APART)
    }
    if (hereRef.current) setStage('done')
  }

  async function turnBack() {
    setError(null)
    setStage('undoing')
    try {
      if (picked.length > 0) await turnIntoBills(groupId, turning.map((t) => t.payment_id))
      await sayRealBills(groupId, rest.map((b) => b.id), false)
      setStage('choosing')
    } catch (err) {
      setStage('done')
      setError(`Couldn't turn them back: ${loadErrorMessage(err)}`)
    }
  }

  const busy = stage !== 'choosing' || !isOnline
  const isDone = stage === 'done' || stage === 'undoing'
  let going = 0

  const list = (sure) => (
    <Card as="ul">
      {names
        .filter((g) => g.sure === sure)
        .map(({ title, list: bills }) => {
          const onHere = bills.filter((b) => on.has(b.id)).length
          const all = onHere === bills.length
          const leaves = stage === 'leaving' && onHere > 0
          return (
            <li key={title} className={leaves ? 'money-leaves' : undefined} style={leaves ? { '--order': Math.min(going++, MOST_APART) } : undefined}>
              <Name
                title={title}
                hint={`${counted(bills.length, 'bill')}, ${format(sumOf(bills))}${onHere > 0 && !all ? ` · ${onHere} on` : ''}`}
                open={openName === title}
                onToggle={() => setOpenName((open) => (open === title ? null : title))}
                toggle={<Switch label={`Turn ${title} into payments`} checked={all} mixed={onHere > 0 && !all} disabled={busy} onChange={() => set(bills, !all)} />}
              >
                {bills.map((b) => (
                  <li key={b.id} className="money-bill">
                    <span className="history-pair" aria-hidden="true">
                      <PersonFace person={personOf(b.from)} isOn={b.from === me} size={13} />
                      <ArrowRightIcon size={12} />
                      <PersonFace person={personOf(b.to)} isOn={b.to === me} size={13} />
                    </span>
                    <span className="set-words">
                      <span>{sides(b)}</span>
                      <span className="set-sub">{formatShortDate(b.at)}</span>
                    </span>
                    <span className="mono">{format(b.amount)}</span>
                    <Switch label={`${sides(b)}, ${format(b.amount)}, ${formatShortDate(b.at)}`} checked={on.has(b.id)} disabled={busy} onChange={(turnOn) => set([b], turnOn)} />
                  </li>
                ))}
              </Name>
            </li>
          )
        })}
    </Card>
  )

  let mainLabel = picked.length === 1 ? 'Turn 1 into a payment' : `Turn ${picked.length.toLocaleString()} into payments`
  if (picked.length === 0) mainLabel = rest.length === 1 ? "It's a real bill" : "They're all real bills"
  if (stage !== 'choosing') mainLabel = picked.length > 0 ? 'Turning them…' : 'Saving…'

  return (
    <div className="page money-page">
      <header className="page-header">
        <BackButton to={`/groups/${groupId}/settings`} />
        <h1>Payments among your bills</h1>
      </header>

      {!isOnline && (
        <p className="status-error" role="alert">
          {OFFLINE_READ_ONLY_MESSAGE}
        </p>
      )}
      {error && (
        <p className="status-error" role="alert">
          {error}
        </p>
      )}

      {isDone ? (
        <>
          <div className="import-middle" role="status">
            {picked.length > 0 ? (
              <Crossing from={personOf(picked[0].from)} to={personOf(picked[0].to)} me={me} coin={symbol} />
            ) : (
              <span className="money-tick" aria-hidden="true">
                <CheckIcon size={30} />
              </span>
            )}
            <h2>{picked.length > 0 ? `${counted(picked.length, 'payment')} now` : 'Bills they stay'}</h2>
            <p>
              {picked.length > 0 && `${format(sumOf(picked))} no longer counts as spending, and everybody owes what they did before. `}
              {rest.length > 0 &&
                `${picked.length > 0 ? `The other ${rest.length === 1 ? 'one stays a bill' : `${rest.length.toLocaleString()} stay bills`}, and you` : 'You'} won't be asked about ${rest.length === 1 ? 'it' : 'them'} again.`}
            </p>
          </div>
          <div className="save-bar">
            <button type="button" className="btn-primary" onClick={() => navigate(`/groups/${groupId}${picked.length > 0 ? '/history' : ''}`)}>
              {picked.length > 0 ? `See ${picked.length === 1 ? 'it' : 'them'} in History` : 'See the group'}
            </button>
            <button type="button" className="btn-secondary money-undo" disabled={stage === 'undoing' || !isOnline} onClick={turnBack}>
              {stage === 'undoing' ? 'Going back…' : picked.length === 0 ? 'Ask me again' : picked.length === 1 ? 'Turn it back into a bill' : 'Turn them back into bills'}
            </button>
          </div>
        </>
      ) : asked === null ? (
        isOnline &&
        !error && (
          <LoadingState label="Looking through your bills…">
            <SkeletonRows count={4} withNote withAmount />
          </LoadingState>
        )
      ) : asked.length === 0 ? (
        <EmptyState icon={SettleIcon} title="Nothing looks like a payment">
          Bills with a name like “Debt” or “Loan”, that one person paid and one other owes in full, show up here.
        </EmptyState>
      ) : (
        <>
          <p className="money-intro">These look like money handed over, not something bought. As payments they stop counting as spending.</p>
          <div className="set-card money-total">
            <p>Counted as spending by mistake</p>
            <p className="mono">
              <RollingAmount text={format(sumOf(picked))} />
            </p>
            <p>Nobody&apos;s balance changes</p>
          </div>
          {names.some((g) => g.sure) && (
            <section>
              <Cap>Surely payments</Cap>
              <p className="money-why">Splitwise&apos;s own name for settling up.</p>
              {list(true)}
            </section>
          )}
          {names.some((g) => !g.sure) && (
            <section>
              <Cap>Could be payments</Cap>
              <p className="money-why">Only you can tell. Turn on the ones that are.</p>
              {list(false)}
            </section>
          )}
          <div className="save-bar">
            <button type="button" className="btn-primary" disabled={busy} onClick={turn}>
              {mainLabel}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

// Every bill with one name: a switch for all of them, and each under it.
function Name({ title, hint, open, onToggle, toggle, children }) {
  const id = useId()
  return (
    <>
      <div className="money-name">
        <button type="button" className="set-line" aria-expanded={open} aria-controls={id} onClick={onToggle}>
          <ChevronIcon size={16} className={`money-turn ${open ? 'is-open' : ''}`} aria-hidden="true" />
          <Words label={title} hint={hint} strong />
        </button>
        {toggle}
      </div>
      <Fold open={open} id={id}>
        <ul className="money-bills">{children}</ul>
      </Fold>
    </>
  )
}

// `mixed`: on for some of what it's for.
function Switch({ label, checked, mixed = false, disabled, onChange }) {
  const ref = useRef(null)
  useEffect(() => {
    ref.current.indeterminate = mixed
  }, [mixed])
  return (
    <span className="switch">
      <input ref={ref} type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch-slider" aria-hidden="true" />
    </span>
  )
}

function Crossing({ from, to, me, coin }) {
  return (
    <div className="money-crossing" aria-hidden="true">
      <PersonFace person={from} isOn={from?.id === me} size={26} />
      <span className="money-road">
        <span>{coin}</span>
      </span>
      <PersonFace person={to} isOn={to?.id === me} size={26} />
    </div>
  )
}
