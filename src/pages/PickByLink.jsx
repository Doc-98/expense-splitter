import { useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import ConfirmSheet from '../components/ConfirmSheet'
import Drawer from '../components/Drawer'
import { PickFace, PickStatuses } from '../components/PickFaces'
import PickBoard from '../components/PickBoard'
import RollingAmount from '../components/RollingAmount'
import { LoadingState, SkeletonLines } from '../components/Skeleton'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { CurrencyOverride } from '../context/CurrencyProvider'
import { listNames } from '../lib/listNames'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { savePendingRedirect } from '../lib/pendingRedirect'
import { hasPicked, isDone, leftItems, partOf, personIn, pickedBy, things, waitedFor, waitingLine } from '../lib/picking'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { useConfirm } from '../lib/useConfirm'
import { usePageArrived } from '../lib/usePageArrived'
import { usePickLink } from '../lib/usePickLink'

// The card you chose stands out for a moment before the receipt comes.
const CHOSEN_MS = 520

// Where a scanned code leads: one bill, for whoever holds the phone, with or
// without an account. Somebody of the group who's signed in goes on to the
// bill's own page (PickItems.jsx).
export default function PickByLink() {
  const { link } = useParams()
  return <Link key={link} link={link} />
}

function Link({ link }) {
  const { session } = useAuth()
  const { isOnline } = useOnlineStatus()
  const signedIn = Boolean(session)
  // Who's signed in decides what it answers.
  const known = session !== undefined
  const pickLink = usePickLink(link, known && isOnline)
  const { answer, failed, reload } = pickLink
  usePageArrived(answer !== undefined || Boolean(failed))

  if (answer?.member) return <Navigate to={`/groups/${answer.member.group_id}/bills/${answer.member.bill_id}${answer.settled ? '' : '/pick'}`} replace />
  const currency = answer?.picking?.bill.currency ?? answer?.currency
  return (
    <CurrencyOverride code={currency}>
      {answer?.picking ? (
        answer.me ? (
          <PickAs {...pickLink} isOnline={isOnline} />
        ) : (
          <WhoAreYou {...pickLink} link={link} signedIn={signedIn} isOnline={isOnline} />
        )
      ) : (
        <LinkPage className={answer?.settled && answer.me ? 'pick-end' : ''}>
          {answer === undefined ? (
            failed || !isOnline ? (
              <div className="pick-message">
                <h1>That didn&rsquo;t load</h1>
                <p role="alert">{isOnline ? failed : "You're offline. It loads once you're connected again."}</p>
                {isOnline && (
                  <button type="button" className="btn-primary" onClick={reload}>
                    Try again
                  </button>
                )}
              </div>
            ) : (
              <LoadingState label="Loading the bill…">
                <SkeletonLines count={6} />
              </LoadingState>
            )
          ) : answer?.settled && answer.me ? (
            <Settled {...answer} />
          ) : (
            <div className="pick-message">
              <h1>This link has stopped working</h1>
              <p>Everything is picked, or somebody turned it off. Ask whoever sent it for a new one.</p>
            </div>
          )}
        </LinkPage>
      )}
    </CurrencyOverride>
  )
}

function LinkPage({ aside, className = '', children }) {
  return (
    <main className={`page pick-page is-link ${className}`}>
      <div className="pick-brand">
        <span>Spesa</span>
        {aside}
      </div>
      {children}
    </main>
  )
}

const payersOf = (payers, myId) => listNames(payers.map((p) => (p.id === myId ? 'you' : p.name)))

function WhoAreYou({ answer: { picking }, claim, lost, problem, link, signedIn, isOnline }) {
  const { format } = useCurrency()
  const navigate = useNavigate()
  const { bill, people } = picking
  const [chosen, setChosen] = useState(null)
  const [warning, setWarning] = useState(null)
  const [taken, setTaken] = useState(null)
  const free = people.filter((p) => p.free)
  const done = people.filter(isDone)
  const busy = people.filter((p) => !p.free && !isDone(p) && p.active)

  function signIn() {
    savePendingRedirect(`/pick/${link}`)
    navigate('/login')
  }

  async function enter(person) {
    setTaken(null)
    setChosen(person.id)
    const shown = new Promise((resolve) => setTimeout(resolve, prefersReducedMotion() ? 0 : CHOSEN_MS))
    // The page changes as soon as the phone is that person.
    const mine = await claim(person.id, shown)
    if (mine) return
    setChosen(null)
    setTaken(person.name)
  }

  return (
    <LinkPage
      aside={
        !signedIn && (
          <button type="button" className="btn-secondary" onClick={signIn}>
            Sign in
          </button>
        )
      }
    >
      <p className="pick-sub">
        {bill.payers.length > 0 ? `${payersOf(bill.payers)} paid ${format(bill.total)} for` : `${format(bill.total)} for`}
      </p>
      <h1 className="pick-title is-large">{bill.title}</h1>
      <h2 className="pick-who-title">{free.length ? 'Who are you?' : 'Everybody is taken care of'}</h2>
      {lost && !taken && <p className="pick-sub">Somebody else is picking under that name now, so choose again.</p>}
      {(problem || taken || !isOnline) && (
        <p className="status-error" role="alert">
          {!isOnline ? OFFLINE_READ_ONLY_MESSAGE : (problem ?? `Somebody is already picking as ${taken}.`)}
        </p>
      )}
      <div className="pick-cards">
        {free.map((p) => (
          <button
            key={p.id}
            type="button"
            className={chosen === null ? '' : chosen === p.id ? 'is-chosen' : 'is-dim'}
            disabled={!isOnline || chosen !== null}
            aria-haspopup={p.account ? 'dialog' : undefined}
            onClick={() => (p.account ? setWarning(p) : enter(p))}
          >
            <PickFace person={p} on={chosen === p.id} size={26} />
            <span className="pick-card-name">{p.name}</span>
            <span className="pick-status">{p.account ? 'has an account' : 'guest'}</span>
          </button>
        ))}
      </div>
      {(done.length > 0 || busy.length > 0) && (
        <p className="pick-sub pick-already">
          {done.length > 0 && `${listNames(done.map((p) => p.name))} ${done.length === 1 ? 'has' : 'have'} already picked. `}
          {busy.length > 0 && `${listNames(busy.map((p) => p.name))} ${busy.length === 1 ? 'is' : 'are'} picking.`}
        </p>
      )}
      <p className="pick-sub pick-missing">
        Not in the list? Ask {bill.payers[0]?.name ?? 'whoever added the bill'} to add you as a guest, and your name shows up here.
      </p>
      {warning && (
        <Drawer title={`${warning.name} has an account`} onClose={() => setWarning(null)}>
          {(close) => (
            <>
              <p>
                You can pick without signing in. {warning.name} gets a notification about it and can change what you picked.
              </p>
              <button
                type="button"
                className="btn-primary drawer-done"
                onClick={() => {
                  close()
                  enter(warning)
                }}
              >
                Go on as {warning.name}
              </button>
              {!signedIn && (
                <div className="drawer-actions">
                  <button type="button" className="btn-secondary" onClick={signIn}>
                    Sign in instead
                  </button>
                </div>
              )}
            </>
          )}
        </Drawer>
      )}
    </LinkPage>
  )
}

// This phone is somebody: their items, or the end of it once they're done.
function PickAs({ answer: { me, picking }, saving, problem, failed, pick, finish, reopen, leave, isOnline }) {
  const { format } = useCurrency()
  const { confirm, sheetProps } = useConfirm()
  const person = personIn(picking, me)
  const { bill } = picking

  async function notMe() {
    const sure =
      !hasPicked(picking, me) ||
      (await confirm({
        title: `Not ${person.name}?`,
        body: `What you picked as ${person.name} is taken out, and you're asked again who you are.`,
        confirmLabel: 'Take it out',
      }))
    if (sure) leave()
  }
  const trouble = isOnline ? (problem ?? failed) : OFFLINE_READ_ONLY_MESSAGE
  const sheet = sheetProps && <ConfirmSheet {...sheetProps} />

  if (isDone(person)) {
    const waiting = waitedFor(picking)
    const left = leftItems(picking).length
    return (
      <LinkPage className="pick-end">
        <AllDone person={person} title={bill.title} payers={bill.payers} me={me} amount={waiting.length ? pickedBy(picking, me) : partOf(picking, me)} />
        <p className="pick-end-note">
          Your picks are saved and you can close this page.
          {waiting.length > 0
            ? ' Your part can still change a little while the others pick.'
            : left > 0 && ` Your part can still change a little: nobody picked ${things(left)} yet.`}
        </p>
        <section className="pick-saved-others">
          <h2 role="status">{waitingLine(picking)}</h2>
          <PickStatuses people={picking.people} myId={me} />
        </section>
        {trouble && (
          <p className="status-error" role="alert">
            {trouble}
          </p>
        )}
        <div className="pick-end-actions">
          <button type="button" className="btn-secondary" disabled={!isOnline} onClick={reopen}>
            Change my picks
          </button>
          <p className="pick-sub">Or open the same link again later, on this phone.</p>
        </div>
      </LinkPage>
    )
  }

  return (
    <main className="page pick-page is-link">
      <PickBoard picking={picking} forId={me} myId={me} saving={saving} problem={trouble} disabled={!isOnline} onPick={pick} onFinish={finish}>
        <div className="pick-as">
          <PickFace person={person} on size={17} />
          <span>
            Picking as <strong>{person.name}</strong>
          </span>
          <button type="button" className="btn-secondary" disabled={!isOnline} onClick={notMe}>
            Not you?
          </button>
        </div>
        <h1 className="pick-title">{bill.title}</h1>
        <p className="pick-sub">
          {format(bill.total)}
          {bill.payers.length > 0 && `, paid by ${payersOf(bill.payers, me)}`}
        </p>
      </PickBoard>
      {sheet}
    </main>
  )
}

function AllDone({ person, title, payers, me, amount }) {
  const { format } = useCurrency()
  const others = payers.filter((p) => p.id !== me)
  return (
    <>
      <PickFace person={person} on done size={38} className="pick-end-face" />
      <h1>All done, {person.name}</h1>
      <p className="pick-end-owe">{amount > 0 && others.length && others.length === payers.length ? `You owe ${payersOf(others)} for ${title}` : `Your part of ${title}`}</p>
      <p className="pick-end-sum mono">
        <RollingAmount text={format(amount)} fromZero />
      </p>
    </>
  )
}

// Everybody has picked and nothing is open: this phone still says what it
// came to, and nothing else of the bill.
function Settled({ me, name, title, payers, part }) {
  return (
    <>
      <AllDone person={{ id: me, name }} title={title} payers={payers} me={me} amount={Number(part)} />
      <p className="pick-end-note">Everybody has picked, so this is final. You can close this page.</p>
    </>
  )
}
