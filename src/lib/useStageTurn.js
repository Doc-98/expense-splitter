import { useEffect, useLayoutEffect, useRef } from 'react'
import { prefersReducedMotion } from './reducedMotion'

// The turning stage of the stats pages (SpendingStage.jsx): three views side
// by side on a wheel, moved by one number. 0 is the ring, 1 the columns, 2
// the line, 3 the ring again, and so on both ways; anything between is
// partway through a turn. The finger sets it, then a spring carries it on to
// a whole number. Every frame goes straight to the few elements that move,
// never through React, which only hears about a turn once it's decided.

const VIEWS = 3
// How far the finger goes for a whole turn: the ring's rim keeps up with it
// (a third of a turn at that radius).
const TURN_PX = 222
const START_PX = 6
// A touch that ends further off than this was a drag, up or down.
const TAP_PX = 12

const clamp = (n, low = 0, high = 1) => Math.max(low, Math.min(high, n))

export const viewOf = (turns) => ((turns % VIEWS) + VIEWS) % VIEWS

// How far each view is from being the one shown: 0 is there, ±1 one away.
export const viewDistances = (at) =>
  Array.from({ length: VIEWS }, (_, i) => ((((i - at + VIEWS / 2) % VIEWS) + VIEWS) % VIEWS) - VIEWS / 2)

// Where a swipe goes when let go, as turns to make (-1, 0 or 1). `speed` is
// in px a millisecond, `distance` in px, both positive to the right. A flick
// counts however short it is; a slow drag has to have come far enough; and
// flicking back the other way takes the drag back.
export function turnsFor({ distance, speed, moving = false }) {
  if (Math.abs(speed) > 0.25) {
    if (!moving && (Math.abs(distance) <= 12 || distance * speed < 0)) return 0
    return -Math.sign(speed)
  }
  return Math.abs(distance) > 55 ? -Math.sign(distance) : 0
}

// One step of the spring, short enough not to overshoot in: [at, speed].
export function springStep(at, speed, to, seconds) {
  for (let left = seconds; left > 0; left -= 0.004) {
    const h = Math.min(left, 0.004)
    speed += (-150 * (at - to) - 24.5 * speed) * h
    at += speed * h
  }
  return [at, speed]
}

function draw(stage, at, shown) {
  const [ringOff, columnsOff, lineOff] = viewDistances(at)
  const [ring, columns, line] = [ringOff, columnsOff, lineOff].map((d) => Math.max(0, 1 - Math.abs(d)))
  const set = (selector, styles) => {
    const el = stage.querySelector(selector)
    if (el) Object.assign(el.style, styles)
  }
  const slide = (off, there) => ({ transform: `translateX(${(off * TURN_PX).toFixed(1)}px)`, opacity: clamp(there * 2 - 0.4) })
  set('.spending-ring', {
    transform: `rotate(${(-90 - 120 * at).toFixed(2)}deg) scale(${(0.8 + 0.2 * ring).toFixed(3)})`,
    opacity: clamp(ring * 2.4 - 0.3),
  })
  set('.spending-ring-middle', { transform: `translateY(${(-87 * (1 - ring)).toFixed(2)}px) scale(${(0.84 + 0.16 * ring).toFixed(4)})` })
  set('.spending-columns', slide(columnsOff, columns))
  set('.spending-line', slide(lineOff, line))
  // The parts inside a view only while it can be seen, and once more after.
  if (columns > 0.15 || shown.columns) {
    const stacks = stage.querySelectorAll('.spending-stack')
    stacks.forEach((el, i) => {
      el.style.transform = `scaleY(${clamp(columns * 1.7 - (i / stacks.length) * 0.7).toFixed(3)})`
    })
    set('.spending-average', { opacity: clamp(columns * 4 - 3) })
  }
  if (line > 0.15 || shown.line) {
    const drawn = clamp(line * 1.25 - 0.25)
    set('.spending-runs', { clipPath: drawn === 1 ? 'none' : `inset(-12px ${((1 - drawn) * 100).toFixed(1)}% -12px -12px)` })
    stage.querySelectorAll('.spending-late').forEach((el) => {
      el.style.opacity = clamp(line * 4 - 3)
    })
  }
  shown.columns = columns > 0.15
  shown.line = line > 0.15
}

// `turns` is where the stage starts from. `onTurn(turns)` says where it's
// going as soon as that's decided, `onTap(x, y)` is a touch that wasn't a
// swipe, and `onStart` the beginning of either.
export function useStageTurn({ stageRef, turns, onTurn, onTap, onStart }) {
  const motion = useRef({ at: turns, to: turns, frame: 0, due: 0, pressed: false, swiping: false, shown: {} })

  const show = (at) => {
    const m = motion.current
    m.at = at
    if (stageRef.current) draw(stageRef.current, at, m.shown)
  }

  // On at the speed it already had, and to rest without bouncing.
  function settle(speed) {
    const m = motion.current
    cancelAnimationFrame(m.frame)
    m.frame = 0
    if (m.at === m.to || prefersReducedMotion()) return show(m.to)
    const from = m.at
    let v = clamp(speed, -9, 9)
    let last = 0
    const step = (time) => {
      let at
      ;[at, v] = springStep(m.at, v, m.to, last ? Math.min(0.05, (time - last) / 1000) : 0.016)
      last = time
      if ((from - m.to) * (at - m.to) < 0 || (Math.abs(at - m.to) < 0.001 && Math.abs(v) < 0.02)) {
        m.frame = 0
        return show(m.to)
      }
      show(at)
      m.frame = requestAnimationFrame(step)
    }
    m.frame = requestAnimationFrame(step)
  }

  function turn(by, speed = 0) {
    motion.current.to += by
    settle(speed)
    if (by) onTurn(motion.current.to)
  }

  // What a render brings in (another period's columns) starts out where the
  // rest already is.
  useLayoutEffect(() => {
    const m = motion.current
    if (!m.frame && !m.pressed) show(m.at)
  })
  useEffect(() => {
    const m = motion.current
    return () => {
      cancelAnimationFrame(m.frame)
      cancelAnimationFrame(m.due)
      m.frame = m.due = 0
      m.at = m.to
    }
  }, [])

  function letGo(e) {
    const m = motion.current
    if (!m.pressed || e.pointerId !== m.id) return
    m.pressed = m.swiping = false
    settle(0)
  }

  return {
    // The short way round to one of the views.
    turnTo(view) {
      const steps = viewOf(view - motion.current.to)
      if (steps) turn(steps === 2 ? -1 : 1)
    },
    handlers: {
      onPointerDown(e) {
        const m = motion.current
        if (m.pressed || e.isPrimary === false || e.button > 0) return
        m.moving = Math.abs(m.at - m.to) > 0.05
        cancelAnimationFrame(m.frame)
        m.frame = 0
        Object.assign(m, { pressed: true, id: e.pointerId, swiping: false, x: e.clientX, y: e.clientY, trail: [[e.timeStamp, e.clientX]] })
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          // The pointer is already gone: its up or cancel is on the way.
        }
      },
      onPointerMove(e) {
        const m = motion.current
        // A second finger resting on it has no say.
        if (!m.pressed || e.pointerId !== m.id) return
        const x = e.clientX
        if (!m.swiping) {
          const across = Math.abs(x - m.x)
          if (across < START_PX || across < Math.abs(e.clientY - m.y)) return
          // From here on, so nothing jumps by the first few pixels.
          Object.assign(m, { swiping: true, fromX: x, from: m.at })
          onStart?.()
        }
        m.trail.push([e.timeStamp, x])
        while (m.trail.length > 2 && e.timeStamp - m.trail[0][0] > 90) m.trail.shift()
        m.next = clamp(m.from - (x - m.fromX) / TURN_PX, m.to - 1, m.to + 1)
        if (!m.due) {
          m.due = requestAnimationFrame(() => {
            m.due = 0
            if (m.swiping) show(m.next)
          })
        }
      },
      onPointerUp(e) {
        const m = motion.current
        if (!m.pressed || e.pointerId !== m.id) return
        m.pressed = false
        if (!m.swiping) {
          settle(0)
          // A touch that caught it mid-turn only stops it there.
          if (!m.moving && Math.hypot(e.clientX - m.x, e.clientY - m.y) <= TAP_PX) {
            onStart?.()
            onTap(e.clientX, e.clientY)
          }
          return
        }
        m.swiping = false
        show(m.next)
        const [start, startX] = m.trail[0]
        const [end, endX] = m.trail[m.trail.length - 1]
        // A finger that has come to rest isn't flicking.
        const speed = e.timeStamp - end < 80 ? (endX - startX) / Math.max(8, end - start) : 0
        turn(turnsFor({ distance: e.clientX - m.x, speed, moving: m.moving }), (-speed * 1000) / TURN_PX)
      },
      onPointerCancel: letGo,
      // Comes after every up and cancel too, when there's nothing left to do.
      // On its own it means neither is coming, and the stage would wait for
      // them for ever.
      onLostPointerCapture(e) {
        if (e.target === e.currentTarget) letGo(e)
      },
    },
  }
}
