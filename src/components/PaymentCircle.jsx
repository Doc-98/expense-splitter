import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { focusNext } from '../lib/focusNext'
import { ringLayout, ringRoad } from '../lib/paymentRing'
import { PaymentAmount, PaymentNote, PersonFace } from './PaymentParts'

const DRAG_FROM = 8
// The name and the balance under a face.
const LABEL_HEIGHT = 34

// Record a payment with everyone in a circle: tap who paid, then who got it,
// or drag from one to the other. The faint roads are the debts there are.
export default function PaymentCircle({ form }) {
  const { people, from, to, me, nameOf, settlement } = form
  const ringRef = useRef(null)
  const [width, setWidth] = useState(358)
  useLayoutEffect(() => {
    const measure = () => ringRef.current?.clientWidth && setWidth(ringRef.current.clientWidth)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  // You first, so you're always at the bottom.
  const seated = [...people].sort((a, b) => (b.id === me) - (a.id === me))
  const ring = ringLayout(seated.length, width)
  const spotOf = (id) => ring.spots[seated.findIndex((m) => m.id === id)]
  const roadBetween = (a, b) => spotOf(a) && spotOf(b) && ringRoad(ring, spotOf(a), spotOf(b))

  const [drag, setDrag] = useState(null)
  const dropped = useRef(false)
  const stopDrag = useRef(null)
  useEffect(() => () => stopDrag.current?.(), [])

  function tap(id) {
    // The end of a drag is a click too.
    if (dropped.current) return
    if (from && to) form.onPeople(id, '')
    else if (from) form.onPeople(from === id ? '' : from, from === id ? '' : id)
    else form.onPeople(to === id ? '' : id, to === id ? '' : to)
  }

  function grab(id, e) {
    // While it's being saved too: disabled buttons still get these.
    const seat = e.currentTarget
    if (e.button !== 0 || seat.matches(':disabled')) return
    // A second finger only ends the first one's drag (`another`, below).
    if (stopDrag.current) return
    const box = ringRef.current.getBoundingClientRect()
    const pointer = e.pointerId
    const pointAt = (event) => ({ x: event.clientX - box.left, y: event.clientY - box.top })
    const start = pointAt(e)
    const under = (point) => {
      const i = ring.spots.findIndex((s) => {
        const [x, y] = [point.x - s.x, point.y - s.y]
        return Math.hypot(x, y) < ring.face * 0.75 || (Math.abs(x) < ring.seat / 2 && y > 0 && y < ring.face / 2 + LABEL_HEIGHT)
      })
      return i !== -1 && seated[i].id !== id ? seated[i].id : null
    }
    let moving = false
    const move = (event) => {
      if (event.pointerId !== pointer) return
      if (seat.matches(':disabled')) return cancel()
      const point = pointAt(event)
      if (!moving && Math.hypot(point.x - start.x, point.y - start.y) < DRAG_FROM) return
      moving = true
      setDrag({ id, point, over: under(point) })
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('pointerdown', another)
      stopDrag.current = null
    }
    const cancel = () => {
      stop()
      setDrag(null)
    }
    const another = (event) => event.pointerId !== pointer && cancel()
    const up = (event) => {
      if (event.pointerId !== pointer) return
      stop()
      if (!moving) return
      setDrag(null)
      dropped.current = true
      setTimeout(() => (dropped.current = false), 60)
      const over = event.type === 'pointerup' && !seat.matches(':disabled') && under(pointAt(event))
      if (over) form.onPeople(id, over)
    }
    stopDrag.current = stop
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('pointerdown', another)
  }

  function showPast() {
    form.onShowPast()
    focusNext(() => ringRef.current?.querySelector('.pay-seat:last-of-type'))
  }

  const giver = drag ? drag.id : from
  const taker = drag ? drag.over : to
  const road = giver && taker ? roadBetween(giver, taker) : null
  const pulled = drag && !drag.over && spotOf(drag.id)
  const others = drag
    ? []
    : (settlement ?? []).filter((d) => !(d.from === from && d.to === to)).map((d) => ({ key: `${d.from} ${d.to}`, road: roadBetween(d.from, d.to) }))

  let title = 'Who paid?'
  if (giver && taker) title = `${nameOf(giver)} paid ${nameOf(taker, true)}`
  else if (giver) title = `${nameOf(giver)} paid…`
  else if (taker) title = `Who paid ${nameOf(taker, true)}?`

  return (
    <>
      <div className={`pay-ring ${drag ? 'is-dragging' : ''}`} ref={ringRef} role="group" aria-label="Who paid, then who got it" style={{ height: ring.height }}>
        <svg width={ring.width} height={ring.height} aria-hidden="true">
          {others.map((o) => o.road && (
            <g key={o.key} className="pay-road is-debt">
              <path d={o.road.d} strokeDasharray="2 7" />
              <path d={o.road.head(9)} />
            </g>
          ))}
          {road && (
            <g className="pay-road">
              <path className="pay-road-flow" d={road.d} strokeDasharray="1 9" />
              <path d={road.head(13)} />
            </g>
          )}
          {pulled && (
            <g className="pay-road">
              <path d={`M${pulled.x} ${pulled.y} L${drag.point.x} ${drag.point.y}`} strokeDasharray="1 9" />
            </g>
          )}
        </svg>
        {seated.map((person, i) => {
          const gives = giver === person.id
          const takes = taker === person.id
          const balance = form.balanceOf(person.id)
          return (
            <button
              key={person.id}
              type="button"
              className={`pay-seat ${gives ? 'is-giving' : ''} ${takes ? 'is-taking' : ''}`}
              aria-pressed={gives || takes}
              style={{ '--order': i, '--face': `${ring.face}px`, width: ring.seat, left: ring.spots[i].x - ring.seat / 2, top: ring.spots[i].y - ring.face / 2 }}
              onClick={() => tap(person.id)}
              onPointerDown={(e) => grab(person.id, e)}
            >
              <PersonFace person={person} isOn={takes} size={ring.face > 50 ? 24 : 20} />
              <span className="pay-seat-name">{nameOf(person.id)}</span>{' '}
              {balance !== null && (
                <span className={`pay-seat-balance mono ${balance < 0 ? 'is-owing' : balance > 0 ? 'is-owed' : ''}`}>
                  {balance === 0 ? 'even' : `${balance > 0 ? '+' : ''}${form.format(balance)}`}
                </span>
              )}
              {(gives || takes) && <span className="visually-hidden">, {gives ? 'paid' : 'got it'}</span>}
            </button>
          )
        })}
        {form.sent && road && (
          <span className="pay-coin is-along mono" aria-hidden="true" style={{ offsetPath: `path('${road.d}')` }}>
            {form.format(form.value)}
          </span>
        )}
      </div>
      <div role="status">
        <h2 className="pay-title">{title}</h2>
      </div>
      <PaymentAmount form={form} />
      <PaymentNote form={form} />
      {form.canShowPast && (
        <button type="button" className="drawer-quiet pay-past" onClick={showPast}>
          Show people who’ve left
        </button>
      )}
    </>
  )
}
