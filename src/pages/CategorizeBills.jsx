import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { matchCategoryByName } from '../lib/billCategorization/categoryMatch'
import { billsByCategory, chosenHere, moveBills, toGoBackTo, toReceipts, withoutGone } from '../lib/billCategorization/receipts'
import { fetchCategories } from '../lib/categories'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { listNames } from '../lib/listNames'
import { createLruCache } from '../lib/lruCache'
import { clearCategories, saveCategories } from '../lib/sortedBills'
import { fetchBillsAndPeople } from '../lib/turnedBills'
import { useBillWords } from '../lib/useBillWords'
import { usePageArrived } from '../lib/usePageArrived'
import { categoryColor } from '../lib/categoryPalette'
import AskAiDrawer from '../components/AskAiDrawer'
import BackButton from '../components/BackButton'
import EmptyState from '../components/EmptyState'
import { LoadingState, SkeletonRows } from '../components/Skeleton'
import SortCheck from '../components/SortCheck'
import SortReceipts, { SaidRow } from '../components/SortReceipts'
import SpendingRing from '../components/SpendingRing'
import { CheckIcon, TagIcon } from '../components/icons'

const WHOLE = { picking: false, ticks: [], open: false, only: null }

const firstToAsk = (receipts) => (receipts.find((r) => r.ask && !r.category) ?? receipts[0])?.id
const counted = (n) => (n === 1 ? '1 bill' : `${n.toLocaleString()} bills`)
const sizeOf = (byCategory) => [...byCategory.values()].reduce((sum, ids) => sum + ids.length, 0)

// What was chosen and not saved, by group, for whoever comes back to the page
// before closing the app: a Map from a bill's id to its category's. Signing
// out forgets it, like every cache of this kind.
const leftOff = createLruCache(5)

// Sort into categories: every bill without one, by name. What has an answer
// already (Splitwise's own category, other bills with the name) is only there
// to check; the names nothing is known about come one at a time, on a
// receipt (SortReceipts.jsx). Nothing is saved until the page after that
// (SortCheck.jsx), and it can all be taken back. Which bill goes where is
// receipts.js's.
export default function CategorizeBills() {
  usePageArrived()
  const { groupId } = useParams()
  const navigate = useNavigate()
  const { isOnline } = useOnlineStatus()

  const [members, setMembers] = useState([])
  const [categories, setCategories] = useState([])
  const [receipts, setReceipts] = useState(null) // null = still loading
  // 'asking', 'checking', 'saving', 'done' or 'undoing'
  const [stage, setStage] = useState('asking')
  const [view, setView] = useState({ now: 0, ...WHOLE })
  const [past, setPast] = useState([]) // what Undo goes back to
  const [guesses, setGuesses] = useState() // a name's key -> category id or null
  const [askingAi, setAskingAi] = useState(false)
  const [saved, setSaved] = useState(new Map()) // category id -> bill ids
  const [taken, setTaken] = useState(0) // bills that had one by the time we saved
  const [before, setBefore] = useState(null) // the receipts as they were when saving began
  const [error, setError] = useState(null)
  const headingRef = useRef(null)
  const words = useBillWords(members)

  useEffect(() => {
    if (!isOnline || receipts) return
    let cancelled = false
    Promise.all([fetchBillsAndPeople(groupId), fetchCategories(groupId)])
      .then(([here, itsCategories]) => {
        if (cancelled) return
        const all = toReceipts(here.bills, itsCategories, leftOff.get(groupId))
        setError(null)
        setMembers(here.members)
        setCategories(itsCategories)
        setReceipts(all)
        setView({ now: firstToAsk(all), ...WHOLE })
        if (!all.some((r) => r.ask)) setStage('checking')
      })
      .catch((err) => !cancelled && setError(`Couldn't load this group's bills: ${loadErrorMessage(err)}`))
    return () => {
      cancelled = true
    }
  }, [groupId, isOnline, receipts])

  // The button that led here is gone.
  useEffect(() => {
    if (stage !== 'asking' && document.activeElement === document.body) headingRef.current?.focus({ preventScroll: true })
  }, [stage])

  const asks = useMemo(() => (receipts ?? []).filter((r) => r.ask), [receipts])
  // Each name once, however many receipts it's on.
  const toAsk = useMemo(() => new Map(asks.filter((r) => !r.category && r.key).map((r) => [r.key, r.name])), [asks])
  const toSave = useMemo(() => billsByCategory(receipts ?? []), [receipts])
  const count = sizeOf(toSave)
  const lastSaid = past.at(-1)?.said ?? ''

  function change(next) {
    setReceipts(next)
    leftOff.set(groupId, chosenHere(next))
  }

  function move(id, ticks, category, then = {}) {
    const from = receipts.find((r) => r.id === id)
    const { receipts: next, moved, id: now } = moveBills(receipts, id, ticks, category)
    if (moved === 0) return
    const some = moved < from.bills.length
    const part = some || receipts.filter((r) => r.key === from.key).length > 1
    const into = categories.find((c) => c.id === category)?.name
    const what = part ? `${moved} of ${from.name}` : from.name
    const are = part && moved > 1
    const said = into ? `${what} ${are ? 'are' : 'is'} in ${into}` : `${what} ${are ? 'have' : 'has'} no category again`
    setError(null)
    // Ticks made in a drawer are the drawer's own.
    const was = stage === 'asking' ? { ...view, ticks: some ? ticks : [], open: false } : { ...WHOLE, now: view.now }
    setPast((p) => [...p, { receipts, view: was, said }])
    change(next)
    setView((v) => ({ ...v, ...then, now: !some && v.now === id ? now : v.now }))
  }

  function undo() {
    const last = past.at(-1)
    change(last.receipts)
    setView(stage === 'asking' ? last.view : { ...WHOLE, now: last.view.now })
    setPast((p) => p.slice(0, -1))
  }

  const look = (what) => setView((v) => ({ ...v, ...what }))

  function check() {
    look(WHOLE)
    setStage('checking')
    window.scrollTo?.(0, 0)
  }

  // What the page's own arrow does first, if anything.
  let stepBack = null
  if (stage === 'asking' && view.open) stepBack = () => look({ open: false, only: view.ticks.length > 0 ? view.ticks : null })
  else if (stage === 'asking' && view.picking) stepBack = () => look(WHOLE)
  else if (stage === 'checking' && asks.length > 0) stepBack = () => setStage('asking')

  function finish() {
    leftOff.set(groupId, new Map())
    setError(null)
    setPast([])
    setStage('done')
    window.scrollTo?.(0, 0)
  }

  async function save() {
    setError(null)
    setStage('saving')
    const { done, failed, error: wrong } = await saveCategories(groupId, toSave)
    const all = new Map(saved)
    for (const [category, ids] of done) all.set(category, [...(all.get(category) ?? []), ...ids])
    setSaved(all)
    const went = new Set([...done.values()].flat())
    const others = new Set([...toSave.values()].flat().filter((id) => !went.has(id) && !failed.has(id)))
    setTaken((t) => t + others.size)
    setBefore((b) => toGoBackTo(b ?? receipts, receipts, others))
    if (!wrong) return finish()
    // What went through isn't to sort any more, and a category that's been
    // deleted meanwhile would fail every time.
    const still = await fetchCategories(groupId).catch(() => categories)
    const lostIn = (c) => (still.some((s) => s.id === c.id) ? 0 : (toSave.get(c.id) ?? []).filter((id) => failed.has(id)).length)
    const gone = categories.filter((c) => lostIn(c) > 0)
    const toRetry = failed.size - gone.reduce((sum, c) => sum + lostIn(c), 0)
    const rest = receipts.flatMap((r) => {
      const bills = r.category ? r.bills.filter((b) => failed.has(b.id)) : r.bills
      return bills.length > 0 ? [{ ...r, bills }] : []
    })
    setCategories(still)
    change(withoutGone(rest, still))
    setBefore((b) => withoutGone(b, still))
    setPast([])
    setStage('checking')
    const through = count - failed.size
    const says = []
    if (gone.length > 0) says.push(`Somebody deleted ${listNames(gone.map((c) => c.name))} meanwhile, so what you put there has no category again.`)
    if (through > 0) says.push(`${through.toLocaleString()} of ${counted(count)} went through.`)
    if (through === 0 && gone.length === 0) says.push(`Nothing was saved: ${loadErrorMessage(wrong)}`)
    // The error itself may be the deleted category's (23503: it isn't there).
    else if (toRetry > 0) says.push(`Save again for the rest${wrong.code === '23503' ? '.' : `: ${loadErrorMessage(wrong)}`}`)
    setError(says.join(' '))
  }

  async function takeBack() {
    setError(null)
    setStage('undoing')
    const { failed, error: wrong } = await clearCategories(groupId, saved)
    if (wrong) {
      setSaved((now) => new Map([...now].map(([category, ids]) => [category, ids.filter((id) => failed.has(id))])))
      setStage('done')
      setError(`${counted(failed.size)} couldn't be taken back: ${loadErrorMessage(wrong)}`)
      return
    }
    change(before)
    setView({ now: firstToAsk(before), ...WHOLE })
    setSaved(new Map())
    setTaken(0)
    setBefore(null)
    setStage('checking')
  }

  const isDone = stage === 'done' || stage === 'undoing'
  const savedCount = sizeOf(saved)
  const without = (receipts ?? []).filter((r) => !r.category)
  const withoutCount = without.reduce((sum, r) => sum + r.bills.length, 0)

  return (
    <div className={`page sort-page ${view.open && stage === 'asking' ? 'is-open' : ''}`}>
      <header className="page-header">
        <BackButton
          to={`/groups/${groupId}/settings`}
          label={stepBack ? (stage === 'checking' ? 'Back to the receipts' : 'Back') : undefined}
          onClick={(e) => {
            if (!stepBack) return
            e.preventDefault()
            stepBack()
          }}
        />
        <h1 ref={headingRef} tabIndex={-1}>
          {(stage === 'checking' || stage === 'saving') && receipts?.length > 0 ? 'Check and save' : 'Sort into categories'}
        </h1>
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

      {receipts === null ? (
        isOnline &&
        !error && (
          <LoadingState label="Looking through your bills…">
            <SkeletonRows count={4} withNote withAmount />
          </LoadingState>
        )
      ) : isDone ? (
        <>
          <div className="import-middle" role="status">
            <div className="sort-ring" aria-hidden="true">
              <SpendingRing
                slices={categories.map((c) => ({ key: c.id, color: categoryColor(c.color), amount: saved.get(c.id)?.length ?? 0 }))}
                whole={savedCount}
                picked={[]}
              />
              <span className="mono">{savedCount.toLocaleString()}</span>
            </div>
            <h2>{counted(savedCount)} sorted</h2>
            <p>
              They count under their category in your stats now.{' '}
              {withoutCount === 0
                ? 'Every bill has a category.'
                : `${counted(withoutCount)} you left out ${withoutCount === 1 ? 'stays' : 'stay'} without one.`}
              {taken > 0 && ` ${counted(taken)} already had one by then, and kept it.`}
            </p>
          </div>
          <div className="save-bar">
            <button type="button" className="btn-primary" onClick={() => navigate(`/groups/${groupId}/stats`)}>
              See the stats
            </button>
            <button type="button" className="btn-secondary sort-take-back" disabled={stage === 'undoing' || !isOnline || savedCount === 0} onClick={takeBack}>
              {stage === 'undoing' ? 'Taking it back…' : 'Take it back'}
            </button>
          </div>
        </>
      ) : receipts.length === 0 ? (
        <EmptyState
          icon={CheckIcon}
          title="Every bill has a category"
          action={
            <Link to={`/groups/${groupId}`} className="btn-secondary">
              Back to the group
            </Link>
          }
        >
          Nothing to do here.
        </EmptyState>
      ) : categories.length === 0 ? (
        <EmptyState
          icon={TagIcon}
          title="No categories yet"
          action={
            <Link to={`/groups/${groupId}/settings?section=categories`} className="btn-secondary">
              Add some
            </Link>
          }
        >
          This group needs some before its bills can be sorted.
        </EmptyState>
      ) : stage === 'asking' ? (
        <SortReceipts
          receipts={asks}
          categories={categories}
          guesses={guesses}
          words={words}
          view={view}
          said={lastSaid}
          canUndo={past.length > 0}
          disabled={!isOnline}
          onView={look}
          onMove={move}
          onUndo={undo}
          onAsk={() => setAskingAi(true)}
          onFinish={check}
        />
      ) : (
        <div className="sort-checking">
          <SortCheck
            receipts={receipts}
            categories={categories}
            words={words}
            savedSome={savedCount > 0}
            disabled={!isOnline || stage === 'saving'}
            headingRef={headingRef}
            onMove={move}
          />
          <div className="save-bar">
            {past.length > 0 && <SaidRow said={lastSaid} onUndo={stage === 'saving' ? null : undo} />}
            {count === 0 && savedCount > 0 ? (
              // The rest didn't go through, and isn't to be saved after all.
              <button type="button" className="btn-primary" onClick={finish}>
                Done, {counted(savedCount)} saved
              </button>
            ) : (
              <button type="button" className="btn-primary" disabled={!isOnline || stage === 'saving' || count === 0} onClick={save}>
                {stage === 'saving' ? 'Saving…' : count === 0 ? 'Nothing to save yet' : `Save ${counted(count)}`}
              </button>
            )}
          </div>
        </div>
      )}

      {askingAi && (
        <AskAiDrawer
          names={[...toAsk.values()]}
          categories={categories}
          onAnswers={(answers) => {
            const answered = [...toAsk].filter(([, name]) => answers.has(name))
            setGuesses((now) => new Map([...(now ?? []), ...answered.map(([key, name]) => [key, matchCategoryByName(answers.get(name), categories)?.id ?? null])]))
          }}
          onClose={() => setAskingAi(false)}
        />
      )}
    </div>
  )
}
