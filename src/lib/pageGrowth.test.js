import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { billGrowsOn, growIntoBill, growIntoGroup, growsOn, isGrowingInto, pageArrived, shrinkIntoRow } from './pageGrowth'

// What the browser does: runs the page change, then plays; `finished`
// resolves when the test says so.
let trips
let ready // rejected, as jsdom draws nothing, unless a test sets it
beforeEach(() => {
  trips = []
  ready = null
  document.startViewTransition = (update) => {
    const trip = { updated: update() }
    trip.finished = new Promise((resolve) => (trip.finish = resolve))
    trips.push(trip)
    return { ready: ready ?? Promise.reject(new Error('skipped')), finished: trip.finished }
  }
  document.body.innerHTML = ['a', 'b']
    .map((id) => `<a data-group-card="${id}"><span class="card-list-item-title">${id}</span></a>`)
    .join('')
})
afterEach(async () => {
  trips.forEach((t) => t.finish())
  await new Promise((resolve) => setTimeout(resolve))
  delete document.startViewTransition
  document.body.innerHTML = ''
})
const named = () =>
  [...document.querySelectorAll('.card-list-item-title')].filter((t) => t.style.getPropertyValue('view-transition-name')).map((t) => t.textContent)

describe('growsOn', () => {
  const tap = { detail: 1, button: 0 }
  it('is for a plain tap or click', () => {
    expect(growsOn(tap)).toBe(true)
    expect(growsOn({ ...tap, detail: 0 })).toBe(false) // the keyboard
    expect(growsOn({ ...tap, button: 1 })).toBe(false)
    expect(growsOn({ ...tap, defaultPrevented: true })).toBe(false) // a swipe, or a press held
    for (const key of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) expect(growsOn({ ...tap, [key]: true })).toBe(false)
  })
  it("isn't without the browser's help, or with less motion asked for", () => {
    window.matchMedia = () => ({ matches: true })
    expect(growsOn(tap)).toBe(false)
    delete window.matchMedia
    delete document.startViewTransition
    expect(growsOn(tap)).toBe(false)
  })
})

describe('growing into a group', () => {
  // jsdom doesn't know this property, so the elements get one that does.
  beforeEach(() => {
    for (const title of document.querySelectorAll('.card-list-item-title')) {
      const set = new Map()
      vi.spyOn(title.style, 'setProperty').mockImplementation((k, v) => set.set(k, v))
      vi.spyOn(title.style, 'removeProperty').mockImplementation((k) => set.delete(k))
      vi.spyOn(title.style, 'getPropertyValue').mockImplementation((k) => set.get(k) ?? '')
    }
  })

  it('changes the page once and leaves nothing behind', async () => {
    const changePage = vi.fn()
    growIntoGroup('a', changePage)
    expect(changePage).toHaveBeenCalledOnce()
    expect(isGrowingInto('a')).toBe(true)
    expect(named()).toEqual(['a'])
    pageArrived()
    await trips[0].updated
    trips[0].finish()
    await vi.waitFor(() => expect(isGrowingInto('a')).toBe(false))
    expect(named()).toEqual([])
    expect(document.documentElement.dataset.travel).toBeUndefined()
  })

  it('lets a second card take over from the first', async () => {
    growIntoGroup('a', vi.fn())
    growIntoGroup('b', vi.fn())
    // Never two names at once, which would cancel the animation.
    expect(named()).toEqual(['b'])
    await trips[0].updated
    trips[0].finish()
    await new Promise((resolve) => setTimeout(resolve))
    expect(isGrowingInto('b')).toBe(true)
    expect(document.documentElement.dataset.travel).toBe('open')
  })
  it('keeps the names when the same card is tapped again before the first trip is over', async () => {
    growIntoGroup('a', vi.fn())
    growIntoGroup('a', vi.fn())
    await trips[0].updated
    trips[0].finish()
    await new Promise((resolve) => setTimeout(resolve))
    expect(named()).toEqual(['a'])
  })
  it('lets go of its animation at the end, so that it never lands on the next trip', async () => {
    const motion = { cancel: vi.fn() }
    document.documentElement.animate = vi.fn(() => motion)
    ready = Promise.resolve()
    growIntoGroup('a', vi.fn())
    await vi.waitFor(() => expect(document.documentElement.animate).toHaveBeenCalledOnce())
    expect(motion.cancel).not.toHaveBeenCalled()
    trips[0].finish()
    await vi.waitFor(() => expect(motion.cancel).toHaveBeenCalledOnce())
    delete document.documentElement.animate
  })

  it('just changes the page in a browser that has no such animation', () => {
    delete document.startViewTransition
    const changePage = vi.fn()
    growIntoGroup('a', changePage)
    expect(changePage).toHaveBeenCalledOnce()
    expect(isGrowingInto('a')).toBe(false)
  })

  it("still changes the page when the browser won't animate it", () => {
    document.startViewTransition = () => {
      throw new Error('no')
    }
    const changePage = vi.fn()
    growIntoGroup('a', changePage)
    expect(changePage).toHaveBeenCalledOnce()
    expect(named()).toEqual([])
    expect(isGrowingInto('a')).toBe(false)
    expect(document.documentElement.dataset.travel).toBeUndefined()
  })
})

describe('growing into a bill', () => {
  const row = (total = '') =>
    `<div data-bill-row="b1"><span class="card-list-item-title">Rent</span><span class="bill-amount-total ${total}">€5.00</span></div>`
  const setUp = (html) => {
    document.body.innerHTML = html
    const names = new Map()
    for (const part of document.querySelectorAll('.card-list-item-title, .bill-amount-total')) {
      vi.spyOn(part.style, 'setProperty').mockImplementation((k, v) => names.set(part, v))
      vi.spyOn(part.style, 'removeProperty').mockImplementation(() => names.delete(part))
    }
    return () => [...names.values()]
  }

  it('sends the name and the total along, and marks the trip as a bill', () => {
    const names = setUp(row())
    growIntoBill('b1', vi.fn())
    expect(names()).toEqual(['bill-title', 'bill-total'])
    expect(document.documentElement.dataset.travelOf).toBe('bill')
    expect(isGrowingInto('b1')).toBe(true)
  })

  it("leaves the dash of a bill you're not in where it is", () => {
    const names = setUp(row('is-uninvolved'))
    growIntoBill('b1', vi.fn())
    expect(names()).toEqual(['bill-title'])
  })

  it('names the row only once the list is back when shrinking', async () => {
    const names = setUp('')
    let namesNow = names
    shrinkIntoRow('b1', () => {
      namesNow = setUp(row())
      pageArrived()
    })
    await trips[0].updated
    expect(namesNow()).toEqual(['bill-title', 'bill-total'])
    trips[0].finish()
    await vi.waitFor(() => expect(document.documentElement.dataset.travelOf).toBeUndefined())
    expect(namesNow()).toEqual([])
  })

  it('stays put where the bill opens beside the list', () => {
    const tap = { detail: 1, button: 0 }
    expect(billGrowsOn(tap)).toBe(true)
    window.matchMedia = (query) => ({ matches: query.includes('min-width') })
    expect(billGrowsOn(tap)).toBe(false)
    delete window.matchMedia
  })
})
