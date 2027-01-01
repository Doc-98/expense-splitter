import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { categoryColor } from '../lib/categoryPalette'
import { totalOf } from '../lib/billCategorization/receipts'
import { prefersReducedMotion } from '../lib/reducedMotion'
import BillTicks, { Unroll } from './BillTicks'
import CategoryGrid from './CategoryGrid'
import { BackArrowIcon, PickSomeIcon, SuggestedIcon, UndoIcon } from './icons'

// As long as in sort.css.
const TEAR_MS = 330
const HOP_MS = 520
const TOSS_MS = 560
const TOSS_APART_MS = 130
const MOST_TOSSED = 12
// How long a stamp is looked at before the next receipt comes.
const NEXT_MS = 950
// More bills than this unroll at once, instead of in a short window.
const LONG = 10
const START_PX = 12
const TURN_PX = 50

const counted = (n) => (n === 1 ? '1 bill' : `${n.toLocaleString()} bills`)

// The names nothing is known about, each on a receipt, to go through one at a
// time: a tap on a category stamps the whole receipt, and its list tears off
// only some of the bills. `view` is { now, picking, ticks, open, only }, which
// the page keeps, as its back arrow and Undo go through it too.
export default function SortReceipts({ receipts, categories, guesses, words, view, said, canUndo, disabled, onView, onMove, onUndo, onAsk, onFinish }) {
  const { now, picking, ticks, open, only } = view
  const [order, setOrder] = useState('Date')
  const [torn, setTorn] = useState([])
  const [hopping, setHopping] = useState([])
  const [tossed, setTossed] = useState([])
  const [drag, setDrag] = useState(null) // how far the finger has pulled, in px
  const pageRef = useRef(null)
  const stripRef = useRef(null)
  const trackRef = useRef(null)
  const press = useRef(null)
  const timers = useRef(new Set())
  const next = useRef(null)
  useEffect(() => {
    const all = timers.current
    return () => all.forEach(clearTimeout)
  }, [])
  const after = (ms, run) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer)
      run()
    }, ms)
    timers.current.add(timer)
    return timer
  }

  const at = Math.max(0, receipts.findIndex((r) => r.id === now))
  const receipt = receipts[at]
  const left = receipts.filter((r) => !r.category)
  const busy = torn.length > 0 || tossed.length > 0
  const manyOf = (r) => receipts.filter((x) => x.key === r.key).length > 1
  const nameOf = (r) => (manyOf(r) ? `${r.name} · ${r.bills.length}` : r.name)
  const categoryOf = (r) => categories.find((c) => c.id === r.category)
  const guess = receipt.category ? undefined : guesses?.get(receipt.key)

  // The name being sorted, in the middle of the strip.
  useEffect(() => {
    const strip = stripRef.current
    const name = strip.querySelector('[aria-current]')
    strip.scrollTo?.({
      left: name.offsetLeft - (strip.clientWidth - name.offsetWidth) / 2,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    })
  }, [receipt.id, receipts.length])

  // Only the receipts near this one are on the page, so one from further
  // along comes in from its side.
  const wasAt = useRef(at)
  useLayoutEffect(() => {
    const from = at - wasAt.current
    wasAt.current = at
    if (Math.abs(from) < 2 || prefersReducedMotion()) return
    trackRef.current.animate?.([{ transform: `translateX(${Math.sign(from) * 60}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], {
      duration: 450,
      easing: 'cubic-bezier(0.25, 0.9, 0.3, 1)',
    })
  }, [at])

  const fresh = { picking: false, ticks: [], open: false, only: null }
  const stay = () => clearTimeout(next.current)
  function change(what) {
    stay()
    onView(what)
  }
  function go(to) {
    const there = receipts[Math.max(0, Math.min(receipts.length - 1, to))]
    setDrag(null)
    if (there.id !== receipt.id) change({ now: there.id, ...fresh })
  }
  function hop(ids) {
    setHopping(ids)
    after(HOP_MS, () => setHopping([]))
  }

  function pickCategory(id) {
    if (busy) return
    stay()
    const some = ticks.length > 0 && ticks.length < receipt.bills.length
    if (some) {
      if (id === receipt.category) return onView({ ticks: [] })
      const tear = () => {
        setTorn([])
        onMove(receipt.id, ticks, id, { ...fresh, picking: receipt.bills.length - ticks.length > 1 })
        hop([id])
      }
      if (prefersReducedMotion()) return tear()
      setTorn(ticks)
      return after(TEAR_MS, tear)
    }
    const clears = receipt.category === id
    onMove(receipt.id, [], clears ? null : id, fresh)
    if (clears) return
    hop([id])
    if (receipt.category) return
    const then = receipts.map((_, n) => receipts[(at + 1 + n) % receipts.length]).find((r) => !r.category && r.id !== receipt.id)
    if (then) next.current = after(NEXT_MS, () => onView({ now: then.id, ...fresh }))
  }

  const rollUp = () => change({ open: false, only: ticks.length > 0 ? ticks : null })

  function finish() {
    if (busy) return
    if (open) return rollUp()
    stay()
    const sorted = receipts.filter((r) => r.category).slice(0, MOST_TOSSED)
    if (sorted.length === 0 || prefersReducedMotion()) return onFinish()
    const rail = trackRef.current.getBoundingClientRect()
    const grid = pageRef.current.querySelector('.category-grid').getBoundingClientRect()
    onView(fresh)
    setTossed(
      sorted.map((r) => {
        const into = pageRef.current.querySelector(`[data-category="${CSS.escape(r.category)}"]`).getBoundingClientRect()
        return {
          id: r.id,
          name: nameOf(r),
          x: into.x + into.width / 2 - rail.x - rail.width / 2,
          y: Math.min(into.y + into.height / 2, grid.bottom) - rail.y - 60,
        }
      })
    )
    sorted.forEach((r, i) => after(TOSS_MS + i * TOSS_APART_MS, () => hop([r.category])))
    after(TOSS_MS + sorted.length * TOSS_APART_MS + 300, onFinish)
  }

  // Dragging from one receipt to the next. Not while some bills are ticked or
  // the list is unrolled: those belong to this one.
  const swipe = {
    onPointerDown(e) {
      if (!e.button && !busy && !open && ticks.length === 0) press.current = { x: e.clientX, by: 0, on: false }
    },
    onPointerMove(e) {
      // Let go of outside the rail.
      if (e.pointerType === 'mouse' && !e.buttons) press.current = null
      if (!press.current) return
      const by = e.clientX - press.current.x
      if (!press.current.on && Math.abs(by) <= START_PX) return
      if (!press.current.on) {
        press.current.on = true
        stay()
        e.currentTarget.setPointerCapture?.(e.pointerId)
      }
      press.current.by = by
      const pastTheEnd = (at === 0 && by > 0) || (at === receipts.length - 1 && by < 0)
      setDrag(pastTheEnd ? by / 3 : by)
    },
    onPointerUp() {
      const by = press.current?.on ? press.current.by : 0
      press.current = null
      if (by) go(at + (by < -TURN_PX ? 1 : by > TURN_PX ? -1 : 0))
    },
    onPointerCancel() {
      press.current = null
      setDrag(null)
    },
  }

  const many = ticks.length
  const these = many === 1 ? 'this one' : `these ${many}`
  let note = picking ? 'Tick the ones that go together' : 'Tap where it belongs'
  if (many > 0) note = `Tap where ${these} ${many === 1 ? 'belongs' : 'belong'}`
  else if (said) note = said

  let goLabel = 'Check and save'
  if (open) goLabel = many > 0 ? `Choose where ${these} ${many === 1 ? 'goes' : 'go'}` : 'Roll it back up'
  else if (left.length === receipts.length) goLabel = 'Leave them all without one'
  else if (left.length > 0) goLabel = `Go on, ${left.length} without one`
  const isMain = open ? many > 0 : left.length === 0

  return (
    <div className="sort-asking" ref={pageRef}>
      <div className="sort-below" data-shut={open || undefined} inert={open}>
        <div>
          <div className="sort-strip" ref={stripRef} role="group" aria-label="Names to sort">
            {receipts.map((r, i) => (
              <button
                key={r.id}
                type="button"
                aria-current={i === at ? 'true' : undefined}
                aria-label={`${r.name}, ${counted(r.bills.length)}, ${categoryOf(r)?.name ?? 'no category yet'}`}
                onClick={() => !busy && go(i)}
              >
                {r.category ? <span className="category-dot" style={{ background: categoryColor(categoryOf(r)?.color) }} /> : <span className="sort-todo" />}
                {nameOf(r)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="slip-slot" aria-hidden="true" />
      <div className="sort-rail" {...swipe}>
        <div className={`sort-track ${drag === null ? '' : 'is-dragged'} ${tossed.length > 0 ? 'is-empty' : ''}`} ref={trackRef} style={{ '--drag': `${drag ?? 0}px` }}>
          {receipts.map((r, i) =>
            Math.abs(i - at) > 2 ? null : (
              <Receipt
                key={r.id}
                receipt={r}
                off={i - at}
                category={categoryOf(r)}
                words={words}
                guess={guesses?.has(r.key) ? (categories.find((c) => c.id === guesses.get(r.key))?.name ?? null) : undefined}
                picking={i === at && picking}
                picked={i === at && (open || only) ? ticks : []}
                disabled={disabled}
                onCome={() => !busy && go(i)}
                onAsk={() => !busy && onAsk()}
                onPick={() => !busy && change({ ...fresh, picking: true, open: r.bills.length > LONG })}
                onBack={() => !busy && (open ? rollUp() : change(fresh))}
                unroll={<Unroll bills={r.bills} open={open} only={only} onClick={() => change({ open: true, only: null })} />}
              >
                <BillTicks
                  bills={r.bills}
                  ticks={ticks}
                  torn={torn}
                  open={open}
                  only={only}
                  order={order}
                  words={words}
                  onTicks={(to) => !busy && change({ ticks: to })}
                  onOrder={setOrder}
                />
              </Receipt>
            )
          )}
        </div>
        {tossed.map((t, i) => (
          <span key={t.id} className="sort-tossed" aria-hidden="true" style={{ '--x': `${t.x}px`, '--y': `${t.y}px`, '--order': i }}>
            {t.name}
          </span>
        ))}
      </div>

      <div className="sort-below" data-shut={open || undefined} inert={open}>
        <div>
          <SaidRow said={note} now={receipt.name} onUndo={canUndo && many === 0 && !busy ? () => { stay(); onUndo() } : null} />
          <CategoryGrid
            className="sort-grid"
            label={`${receipt.name} is`}
            categories={categories}
            value={many > 0 ? null : receipt.category}
            hint={many > 0 ? null : guess}
            hopping={hopping}
            disabled={disabled}
            onPick={pickCategory}
          />
        </div>
      </div>
      <div className="save-bar">
        <button type="button" className={isMain ? 'btn-primary' : 'btn-secondary'} disabled={disabled} onClick={finish}>
          {goLabel}
        </button>
      </div>
    </div>
  )
}

// What just happened, with a way to take it back.
export function SaidRow({ said, now, onUndo }) {
  return (
    <div className="sort-said">
      <p role="status">
        {now && <span className="visually-hidden">{now}: </span>}
        {said}
      </p>
      {onUndo && (
        <button type="button" className="sort-undo" onClick={onUndo}>
          <UndoIcon size={14} />
          Undo
        </button>
      )}
    </div>
  )
}

function Receipt({ receipt, off, category, words, guess, picking, picked, disabled, onCome, onAsk, onPick, onBack, unroll, children }) {
  const { name, bills } = receipt
  const headRef = useRef(null)
  // The button that opened or closed the list is gone: its place is the head.
  const was = useRef(picking)
  useEffect(() => {
    if (was.current !== picking && document.activeElement === document.body) headRef.current?.querySelector('button')?.focus({ preventScroll: true })
    was.current = picking
  }, [picking])
  let summary = `${counted(bills.length)}, ${words.format(totalOf(bills))}${bills.length > 1 ? ' in all' : ''}`
  if (picking) summary = counted(bills.length)
  if (picked.length > 0) {
    summary = `${picked.length} of ${bills.length}, ${words.format(totalOf(bills.filter((b) => picked.includes(b.id))))}`
  }
  return (
    <div className={`sort-slip ${off === 0 ? 'is-now' : ''}`} style={{ '--off': off }} onClick={off === 0 ? undefined : onCome}>
      <div className="slip-paper" inert={off !== 0} aria-hidden={off !== 0 || undefined}>
        <div className="slip-sheet">
          <div className={`sort-head ${picking ? 'is-picking' : ''}`} ref={headRef}>
            {picking && (
              <button type="button" className="icon-btn" aria-label="Back to the whole receipt" onClick={onBack}>
                <BackArrowIcon size={22} />
              </button>
            )}
            <h2>{name}</h2>
            <p>{summary}</p>
            {bills.length > 1 && !picking && (
              <button type="button" className="icon-btn" aria-label={`Look at the ${bills.length} bills and pick some`} disabled={disabled} onClick={onPick}>
                <PickSomeIcon size={22} />
              </button>
            )}
          </div>
          {picking ? (
            children
          ) : (
            <>
              <ul className="sort-lines">
                {bills.slice(0, 3).map((bill) => (
                  <li key={bill.id}>
                    <span>{words.date(bill)}</span> <span>{words.payer(bill)} paid</span> <span className="mono">{words.amount(bill)}</span>
                  </li>
                ))}
                {bills.length > 3 && <li>and {bills.length - 3} more</li>}
              </ul>
              <div className={`sort-spot ${category ? 'is-filled' : ''}`}>
                {category ? (
                  <span key={category.id} className="sort-stamp" style={{ borderColor: categoryColor(category.color) }}>
                    {category.name}
                  </span>
                ) : (
                  <>
                    <span>{guess === undefined ? 'No category yet' : guess ? `AI's guess: ${guess}` : "AI couldn't tell"}</span>
                    {!guess && receipt.key && (
                      <button type="button" className="btn-secondary" disabled={disabled} onClick={onAsk}>
                        <SuggestedIcon size={16} />
                        Ask AI
                      </button>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {picking && unroll}
    </div>
  )
}
