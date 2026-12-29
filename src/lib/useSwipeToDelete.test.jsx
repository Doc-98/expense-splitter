import { readStylesheet } from '../testing/readStylesheet'
import { describe, expect, it, vi } from 'vitest'
import { createEvent, fireEvent, render, screen } from '@testing-library/react'
import { useSwipeToDelete } from './useSwipeToDelete'

// Two rows wired exactly the way ItemRow/GroupView/History wire theirs: a
// delete strip plus a sliding foreground with its own click handler.
function Harness({ onRowClick, onDelete, renders }) {
  const { bind } = useSwipeToDelete()
  renders.count++
  return ['a', 'b'].map((id) => {
    const swipe = bind(id, () => onDelete(id))
    return (
      <div key={id}>
        <button type="button" {...swipe.deleteButton}>
          Remove {id}
        </button>
        <button type="button" data-testid={`row-${id}`} data-open={swipe.isOpen} onClick={() => onRowClick(id)} {...swipe.row}>
          Row {id}
        </button>
      </div>
    )
  })
}

function setup() {
  const onRowClick = vi.fn()
  const onDelete = vi.fn()
  const renders = { count: 0 }
  render(<Harness onRowClick={onRowClick} onDelete={onDelete} renders={renders} />)
  return { onRowClick, onDelete, renders, row: (id) => screen.getByTestId(`row-${id}`) }
}

// Pointer events with a controlled timeStamp (fireEvent can't set it), so
// drag speed is deterministic.
function pointer(el, type, { x = 0, y = 0, t = 0, pointerType = 'touch' } = {}) {
  const event = createEvent[type](el, { clientX: x, clientY: y, pointerType, pointerId: 1, button: 0 })
  Object.defineProperty(event, 'timeStamp', { value: t })
  fireEvent(el, event)
}

// A drag through [x, t] points (y stays 0), then release.
function drag(el, points, { pointerType = 'touch', end = 'pointerUp' } = {}) {
  const [[x0, t0], ...rest] = points
  pointer(el, 'pointerDown', { x: x0, t: t0, pointerType })
  for (const [x, t] of rest) pointer(el, 'pointerMove', { x, t, pointerType })
  const [xEnd, tEnd] = points[points.length - 1]
  pointer(el, end, { x: xEnd, t: tEnd, pointerType })
}

// A slow, deliberate drag from 200px to `toX`, ending with the finger still.
function slowDrag(el, toX, opts) {
  const points = [[200, 0]]
  for (let x = 200, t = 0; x > toX; ) {
    x = Math.max(toX, x - 5)
    t += 50
    points.push([x, t])
  }
  points.push([toX, points[points.length - 1][1] + 200])
  drag(el, points, opts)
}

function tap(el, { pointerType = 'touch' } = {}) {
  pointer(el, 'pointerDown', { x: 100, pointerType })
  pointer(el, 'pointerUp', { x: 100, pointerType })
  fireEvent.click(el)
}

describe('useSwipeToDelete — following the finger', () => {
  it('moves the row with the finger without re-rendering the list on every move', () => {
    const { row, renders } = setup()
    const before = renders.count

    pointer(row('a'), 'pointerDown', { x: 200, t: 0 })
    pointer(row('a'), 'pointerMove', { x: 180, t: 16 })
    expect(row('a').style.transform).toBe('translateX(-20px)')
    expect(row('a').style.transition).toBe('none')
    pointer(row('a'), 'pointerMove', { x: 150, t: 32 })
    pointer(row('a'), 'pointerMove', { x: 170, t: 48 })

    expect(row('a').style.transform).toBe('translateX(-30px)')
    expect(renders.count).toBe(before)
  })

  it('never slides further than the delete strip, or to the right', () => {
    const { row } = setup()
    pointer(row('a'), 'pointerDown', { x: 200, t: 0 })
    pointer(row('a'), 'pointerMove', { x: 20, t: 16 })
    expect(row('a').style.transform).toBe('translateX(-76px)')
    pointer(row('a'), 'pointerMove', { x: 300, t: 32 })
    expect(row('a').style.transform).toBe('translateX(0px)')
  })

  it('leaves a mostly vertical movement to page scrolling', () => {
    const { row } = setup()
    pointer(row('a'), 'pointerDown', { x: 200, y: 0, t: 0 })
    pointer(row('a'), 'pointerMove', { x: 194, y: 20, t: 16 })
    pointer(row('a'), 'pointerMove', { x: 100, y: 22, t: 32 })
    expect(row('a').style.transform).toBe('translateX(0px)')
  })
})

describe('useSwipeToDelete — settling on release', () => {
  it('opens when dragged past halfway', () => {
    const { row } = setup()
    slowDrag(row('a'), 150) // 50px of 76
    expect(row('a').dataset.open).toBe('true')
    expect(row('a').style.transform).toBe('translateX(-76px)')
    expect(row('a').style.transition).not.toBe('none')
  })

  it('snaps back, all the way, when released short of halfway', () => {
    const { row } = setup()
    slowDrag(row('a'), 170) // 30px
    expect(row('a').dataset.open).toBe('false')
    // Rendered state is unchanged (closed before, closed after), so React
    // won't touch the style — the hook itself has to put the row back.
    expect(row('a').style.transform).toBe('translateX(0px)')
  })

  it('opens on a quick flick even if it ends short of halfway', () => {
    const { row } = setup()
    drag(row('a'), [
      [200, 0],
      [190, 10],
      [175, 20],
    ])
    expect(row('a').dataset.open).toBe('true')
  })

  it('closes an open row on a quick flick back', () => {
    const { row } = setup()
    slowDrag(row('a'), 100)
    expect(row('a').dataset.open).toBe('true')
    drag(row('a'), [
      [100, 1000],
      [110, 1010],
      [125, 1020],
    ])
    expect(row('a').dataset.open).toBe('false')
    expect(row('a').style.transform).toBe('translateX(0px)')
  })

  it("settles by position when the browser takes the gesture over", () => {
    const { row } = setup()
    slowDrag(row('a'), 140, { end: 'pointerCancel' })
    expect(row('a').dataset.open).toBe('true')
    slowDrag(row('b'), 180, { end: 'pointerCancel' })
    expect(row('b').dataset.open).toBe('false')
    expect(row('b').style.transform).toBe('translateX(0px)')
  })
})

describe('useSwipeToDelete — taps after a swipe', () => {
  it('does not swallow the next tap after a touch swipe (which never ends in a click)', () => {
    const { row, onRowClick } = setup()
    slowDrag(row('a'), 100) // opens a; touch drags produce no click event
    tap(row('b'))
    expect(onRowClick).toHaveBeenCalledWith('b')
  })

  it('swallows the click a mouse drag ends with', () => {
    const { row, onRowClick } = setup()
    slowDrag(row('a'), 170, { pointerType: 'mouse' })
    fireEvent.click(row('a'))
    expect(onRowClick).not.toHaveBeenCalled()
    tap(row('a'), { pointerType: 'mouse' })
    expect(onRowClick).toHaveBeenCalledWith('a')
  })

  it('closes an open row when it is tapped, without also activating it', () => {
    const { row, onRowClick } = setup()
    slowDrag(row('a'), 100)
    tap(row('a'))
    expect(row('a').dataset.open).toBe('false')
    expect(onRowClick).not.toHaveBeenCalled()
  })

  it('closes an open row when another row is touched', () => {
    const { row, onRowClick } = setup()
    slowDrag(row('a'), 100)
    tap(row('b'))
    expect(row('a').dataset.open).toBe('false')
    expect(onRowClick).toHaveBeenCalledWith('b')
  })

  it('deletes on the first tap of the revealed button', () => {
    const { row, onDelete } = setup()
    slowDrag(row('a'), 100)
    fireEvent.click(screen.getByRole('button', { name: 'Remove a' }))
    expect(onDelete).toHaveBeenCalledWith('a')
    expect(row('a').dataset.open).toBe('false')
  })
})

// A phone can drop the click after a swipe altogether (the browser spends
// the tap stopping a gesture of its own), so Remove acts on the finger
// lifting off it, and the swipe itself keeps the browser out of it.
describe('useSwipeToDelete — the Remove tap on a phone', () => {
  const removeButton = (id) => screen.getByRole('button', { name: `Remove ${id}` })

  it('deletes when the finger lifts off Remove, even if no click follows', () => {
    const { row, onDelete } = setup()
    slowDrag(row('a'), 100)
    pointer(removeButton('a'), 'pointerDown', { x: 300, y: 10 })
    pointer(removeButton('a'), 'pointerUp', { x: 302, y: 11 })
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(onDelete).toHaveBeenCalledWith('a')
    expect(row('a').dataset.open).toBe('false')
  })

  it('swallows the click that follows, wherever it lands', () => {
    const { row, onDelete, onRowClick } = setup()
    slowDrag(row('a'), 100)
    pointer(removeButton('a'), 'pointerDown', { x: 300 })
    pointer(removeButton('a'), 'pointerUp', { x: 300 })
    // The row under the finger is now the next one: its click must not open it.
    fireEvent.click(row('b'))
    expect(onRowClick).not.toHaveBeenCalled()
    expect(onDelete).toHaveBeenCalledTimes(1)
    // Only the one click: the next tap works as usual.
    tap(row('b'))
    expect(onRowClick).toHaveBeenCalledWith('b')
  })

  it('deletes once when the click lands on Remove itself', () => {
    const { row, onDelete } = setup()
    slowDrag(row('a'), 100)
    pointer(removeButton('a'), 'pointerDown', { x: 300 })
    pointer(removeButton('a'), 'pointerUp', { x: 300 })
    fireEvent.click(removeButton('a'))
    expect(onDelete).toHaveBeenCalledTimes(1)
  })

  it("keeps the touch's follow-up mousedown from moving focus back onto Remove", () => {
    const { row } = setup()
    slowDrag(row('a'), 100)
    pointer(removeButton('a'), 'pointerDown', { x: 300 })
    pointer(removeButton('a'), 'pointerUp', { x: 300 })
    // false: default prevented, so the browser doesn't focus what was pressed.
    expect(fireEvent.mouseDown(removeButton('a'))).toBe(false)
    expect(fireEvent.mouseDown(row('b'))).toBe(true)
    // The click that follows, so the guard doesn't outlive this test.
    fireEvent.click(removeButton('a'))
  })

  it('does not delete when the finger slides off Remove before lifting', () => {
    const { row, onDelete } = setup()
    slowDrag(row('a'), 100)
    pointer(removeButton('a'), 'pointerDown', { x: 300 })
    pointer(removeButton('a'), 'pointerUp', { x: 330 })
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('does not delete on a lift that never pressed Remove', () => {
    const { row, onDelete } = setup()
    slowDrag(row('a'), 100)
    pointer(removeButton('a'), 'pointerUp', { x: 300 })
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('still deletes from the keyboard (a click with no pointer before it)', () => {
    const { onDelete } = setup()
    fireEvent.click(removeButton('b'))
    expect(onDelete).toHaveBeenCalledWith('b')
  })

  it('cancels the touchmoves of a sideways swipe, so the browser starts no gesture of its own', () => {
    const { row } = setup()
    pointer(row('a'), 'pointerDown', { x: 200, t: 0 })
    // Before it counts as a swipe, touchmoves are left alone.
    expect(fireEvent.touchMove(row('a'))).toBe(true)
    pointer(row('a'), 'pointerMove', { x: 180, t: 16 })
    expect(fireEvent.touchMove(row('a'))).toBe(false)
    pointer(row('a'), 'pointerUp', { x: 180, t: 32 })
    // The listener goes with the gesture.
    expect(fireEvent.touchMove(row('a'))).toBe(true)
  })

  it('leaves the touchmoves of a vertical scroll alone', () => {
    const { row } = setup()
    pointer(row('a'), 'pointerDown', { x: 200, y: 0, t: 0 })
    pointer(row('a'), 'pointerMove', { x: 198, y: 30, t: 16 })
    expect(fireEvent.touchMove(row('a'))).toBe(true)
  })

  it('does not listen to touchmoves for a mouse drag', () => {
    const { row } = setup()
    pointer(row('a'), 'pointerDown', { x: 200, t: 0, pointerType: 'mouse' })
    pointer(row('a'), 'pointerMove', { x: 180, t: 16, pointerType: 'mouse' })
    expect(fireEvent.touchMove(row('a'))).toBe(true)
  })
})

// jsdom doesn't lay out or scroll, so the one thing a real browser needs
// most is checked against the stylesheet itself: without touch-action: pan-y
// on a swipe row, the browser claims the horizontal drag after a few px
// (pointercancel) and the row barely moves — which is exactly how the group
// page's bill rows shipped once. Every element that spreads `swipe.row`
// (ReceiptSlip, GroupGuestsSection, GroupView, History) matches one of these.
describe('useSwipeToDelete — stylesheet', () => {
  // Read from disk: Vitest stubs out CSS imports (even ?raw) as empty.
  const css = readStylesheet()
  const ruleBody = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const match = css.match(new RegExp(`(^|\\n)${escaped}\\s*\\{([^}]*)\\}`))
    return match ? match[2] : ''
  }

  it.each(['.slip-item-row', '.guest-row-name', '.bill-row-shell .card-list-item'])(
    '%s leaves horizontal drags to the swipe (touch-action: pan-y)',
    (selector) => {
      expect(ruleBody(selector)).toMatch(/touch-action:\s*pan-y/)
    }
  )
})
