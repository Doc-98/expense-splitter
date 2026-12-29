import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeNewBill, closePage, growIntoBill, growsOn, isGrowingInto, isTravelling, openNewBill, openPage, pageArrived, shrinkIntoRow, travelEnded } from './pageGrowth'
import { setPageOpening } from './pageOpening'
import { rememberPage } from './pageTrail'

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
    .map((id) => `<a data-group-card="${id}"><span class="card-list-item-title" data-fly="group.title">${id}</span></a>`)
    .join('')
})
afterEach(async () => {
  trips.forEach((t) => t.finish())
  await new Promise((resolve) => setTimeout(resolve))
  delete document.startViewTransition
  document.body.innerHTML = ''
  localStorage.clear()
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

describe('opening a group', () => {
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
    openPage('group', changePage, 'a')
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
    openPage('group', vi.fn(), 'a')
    openPage('group', vi.fn(), 'b')
    // Never two names at once, which would cancel the animation.
    expect(named()).toEqual(['b'])
    await trips[0].updated
    trips[0].finish()
    await new Promise((resolve) => setTimeout(resolve))
    expect(isGrowingInto('b')).toBe(true)
    expect(document.documentElement.dataset.travel).toBe('open')
  })
  it('changes the page once when tapped again before the browser has its picture', () => {
    const updates = []
    document.startViewTransition = (update) => {
      updates.push(update)
      return { ready: Promise.reject(new Error('skipped')), finished: new Promise((resolve) => trips.push({ finish: resolve })) }
    }
    const first = vi.fn()
    const later = vi.fn()
    openPage('group', first, 'a')
    openPage('group', later, 'b')
    closePage('group', later, 'a')
    growIntoBill('b1', later)
    shrinkIntoRow('b1', later)
    for (const update of updates) update()
    expect(first).toHaveBeenCalledOnce()
    expect(later).not.toHaveBeenCalled()
    pageArrived()
  })
  it('takes any id an address can hold', () => {
    const changePage = vi.fn()
    closePage('group', changePage, 'a"]b')
    pageArrived()
    shrinkIntoRow('a"]b\\', changePage)
    expect(changePage).toHaveBeenCalledTimes(2)
  })
  it('keeps the names when the same card is tapped again before the first trip is over', async () => {
    openPage('group', vi.fn(), 'a')
    openPage('group', vi.fn(), 'a')
    await trips[0].updated
    trips[0].finish()
    await new Promise((resolve) => setTimeout(resolve))
    expect(named()).toEqual(['a'])
  })
  it('has the page come in piece by piece, for a moment only', async () => {
    vi.useFakeTimers()
    openPage('group', pageArrived, 'a')
    await trips[0].updated
    expect(document.documentElement.dataset.arriving).toBe('group')
    vi.advanceTimersByTime(2000)
    expect(document.documentElement.dataset.arriving).toBeUndefined()
    vi.useRealTimers()
  })

  it.each(['sheet', 'side'])('leaves everything on the page when it opens as a %s', async (opening) => {
    setPageOpening(opening)
    openPage('group', pageArrived, 'a')
    expect(document.documentElement.dataset.travelStyle).toBe(opening)
    expect(named()).toEqual([])
    await trips[0].updated
    expect(document.documentElement.dataset.arriving).toBeUndefined()
  })

  it('just changes the page in a browser that has no such animation', () => {
    delete document.startViewTransition
    const changePage = vi.fn()
    openPage('group', changePage, 'a')
    expect(changePage).toHaveBeenCalledOnce()
    expect(isTravelling()).toBe(false)
  })

  it("still changes the page when the browser won't animate it", () => {
    document.startViewTransition = () => {
      throw new Error('no')
    }
    const changePage = vi.fn()
    openPage('group', changePage, 'a')
    expect(changePage).toHaveBeenCalledOnce()
    expect(named()).toEqual([])
    expect(isGrowingInto('a')).toBe(false)
    expect(document.documentElement.dataset.travel).toBeUndefined()
  })
})

describe('what comes along to a page', () => {
  // jsdom doesn't keep this property.
  const setUp = (html) => {
    document.body.innerHTML = html
    for (const part of document.querySelectorAll('[data-fly]')) {
      vi.spyOn(part.style, 'setProperty').mockImplementation((k, v) => (part.dataset.named = v))
      vi.spyOn(part.style, 'removeProperty').mockImplementation(() => delete part.dataset.named)
    }
  }
  const names = () => [...document.querySelectorAll('[data-named]')].map((part) => part.dataset.named)
  const group = `<h1 data-fly="group.title">Flat</h1><i data-fly="group.face.m2 settle.face.m2"></i><b data-fly="settle.amount.m2">5</b>
    <a data-fly="record.button">Record</a><div data-fly="fabs"></div>`
  const settle = '<i data-fly="settle.face.m2"></i><b data-fly="settle.amount.m2">5</b><i data-fly="settle.face.m3"></i>'

  it('is what belongs to that page, and what both of them have', async () => {
    setUp(group)
    openPage('settle', () => {
      setUp(settle)
      pageArrived()
    })
    await trips[0].updated
    // m3 has nowhere to come from: it shows up with the rest of the page.
    expect(names()).toEqual(['fly-settle-face-m2', 'fly-settle-amount-m2'])
  })

  it('names what is on the page being left, with the floating buttons', () => {
    setUp(group)
    openPage('settle', vi.fn())
    expect(names()).toEqual(['fly-settle-face-m2', 'fly-settle-amount-m2', 'fly-fabs'])
  })

  it('goes back the same way, and brings the floating buttons back', async () => {
    setUp(settle)
    closePage('settle', () => {
      setUp(group)
      pageArrived()
    })
    expect(document.documentElement.dataset.travel).toBe('close')
    await trips[0].updated
    expect(names()).toEqual(['fly-settle-face-m2', 'fly-settle-amount-m2', 'fly-fabs'])
  })

  it('is the same for your own stats as for a group’s', () => {
    setUp('<i data-fly="stats.ring"></i>')
    openPage('your-stats', vi.fn())
    expect(names()).toEqual(['fly-stats-ring'])
  })

  it("leaves a group's gear where it is when your own settings open", () => {
    document.body.insertAdjacentHTML('beforeend', '<svg data-fly="settings.gear"></svg>')
    const gear = document.querySelector('[data-fly="settings.gear"]')
    const name = vi.spyOn(gear.style, 'setProperty')
    openPage('your-settings', vi.fn())
    expect(name).not.toHaveBeenCalled()
    openPage('settings', vi.fn())
    expect(name).toHaveBeenCalledWith('view-transition-name', 'fly-settings-gear')
  })

  it('finds the page under it where you left it', async () => {
    window.scrollTo = vi.fn()
    window.scrollY = 240
    rememberPage(window.location.pathname)
    setUp(group)
    openPage('settle', pageArrived)
    await trips[0].updated
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0)
    window.scrollY = 0
    closePage('settle', pageArrived)
    await trips[1].updated
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 240)
  })

  it('finds the page two quick swipes lead to where you left that one', async () => {
    window.scrollTo = vi.fn()
    rememberPage('/')
    window.scrollY = 120
    openPage('group', pageArrived, 'g1')
    await trips[0].updated
    rememberPage('/groups/g1')
    window.scrollY = 500
    openPage('history', pageArrived)
    await trips[1].updated
    // Closing History, but the address is the home page's by the time it's done.
    closePage('history', pageArrived)
    await trips[2].updated
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 120)
    window.scrollY = 0
  })

  it('says when it is over', async () => {
    setUp(group)
    openPage('settle', pageArrived)
    const over = vi.fn()
    travelEnded().then(over)
    await trips[0].updated
    expect(over).not.toHaveBeenCalled()
    trips[0].finish()
    await vi.waitFor(() => expect(over).toHaveBeenCalled())
    expect(isTravelling()).toBe(false)
  })
})

// What a browser that draws has: its pictures of the page, and moving them.
function drawing(pictured = true) {
  const motions = []
  window.DOMMatrix = class {
    m41 = 0
    m42 = 0
  }
  document.documentElement.animate = vi.fn((frames, options) => {
    const motion = { frames, options, cancel: vi.fn() }
    motions.push(motion)
    return motion
  })
  // The browser has a picture of these parts.
  const real = window.getComputedStyle
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) =>
    pseudo ? { transform: 'none', width: pictured ? '56px' : 'auto', height: pictured ? '56px' : 'auto' } : real(element)
  )
  ready = Promise.resolve()
  return motions
}
afterEach(() => {
  window.getComputedStyle.mockRestore?.()
  delete document.documentElement.animate
  delete window.DOMMatrix
})

describe('a new bill, out of the +', () => {
  const PLUS = '<div class="fab-group"><button class="fab fab-small"></button><button class="fab"></button></div>'

  it('spreads over the page and is taken back, letting go of its animations each time', async () => {
    document.body.innerHTML = PLUS
    const motions = drawing()
    openNewBill(() => {
      document.body.innerHTML = ''
      pageArrived()
    })
    await vi.waitFor(() => expect(motions).toHaveLength(3))
    expect(document.documentElement.dataset).toMatchObject({ travelStyle: 'bloom', travelOf: 'new-bill', arriving: 'new-bill' })
    expect(motions[0].options).toMatchObject({ pseudoElement: '::view-transition-new(root)', fill: 'both' })
    trips[0].finish()
    await vi.waitFor(() => motions.forEach((m) => expect(m.cancel).toHaveBeenCalledOnce()))

    closeNewBill(() => {
      document.body.innerHTML = PLUS
      pageArrived()
    })
    await vi.waitFor(() => expect(motions).toHaveLength(6))
    expect(motions[3].options.pseudoElement).toBe('::view-transition-old(root)')
  })

  it('only fades where there is no + to go back to', async () => {
    document.body.innerHTML = ''
    const motions = drawing()
    closeNewBill(pageArrived)
    await vi.waitFor(() => expect(motions).toHaveLength(1))
    expect(motions[0].frames).toEqual([{ opacity: 1 }, { opacity: 0 }])
  })

  it('only fades when the + came in too late to be in the picture', async () => {
    document.body.innerHTML = ''
    const motions = drawing(false)
    closeNewBill(() => {
      document.body.innerHTML = PLUS
      pageArrived()
    })
    await vi.waitFor(() => expect(motions).toHaveLength(1))
    expect(motions[0].frames).toEqual([{ opacity: 1 }, { opacity: 0 }])
  })
})

describe('growing into a bill', () => {
  it('has the row become the line the receipt hangs from, and lets go of it at the end', async () => {
    document.body.innerHTML = row()
    const motions = drawing()
    growIntoBill('b1', () => {
      document.body.innerHTML = '<div class="bill-page"><div class="slip-slot"></div></div>'
      pageArrived()
    })
    await vi.waitFor(() => expect(motions).toHaveLength(1))
    expect(motions[0].options.pseudoElement).toBe('::view-transition-group(bill-line)')
    expect(motions[0].cancel).not.toHaveBeenCalled()
    trips[0].finish()
    await vi.waitFor(() => expect(motions[0].cancel).toHaveBeenCalledOnce())
  })

  const row = (total = '') =>
    `<div data-bill-row="b1"><span class="card-list-item-title">Rent</span><span class="bill-amount-total ${total}">€5.00</span></div>`
  let flying
  const setUp = (html) => {
    document.body.innerHTML = html
    const names = new Map()
    flying = names
    for (const part of document.querySelectorAll('.card-list-item-title, .bill-amount-total, .bill-title-text, .bill-total-figure')) {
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

  it.each(['sheet', 'side'])('opens out of its row also where pages open as a %s', (opening) => {
    const names = setUp(row())
    setPageOpening(opening)
    growIntoBill('b1', vi.fn())
    expect(document.documentElement.dataset.travelStyle).toBe('line')
    expect(names()).toEqual(['bill-title', 'bill-total'])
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

  const page = '<h1 class="bill-title-text">Rent</h1><span class="bill-total-figure">€5.00</span>'
  const named = () => [...flying.keys()].map((part) => part.classList[0])

  it('names only one side at a time where the bill opens beside the list', async () => {
    setUp(`<div class="group-split-list">${row()}</div>${page}`)
    document.querySelector('.group-split-list').getBoundingClientRect = () => ({ top: 0, bottom: 600 })
    document.querySelector('[data-bill-row]').getBoundingClientRect = () => ({ top: 100, bottom: 160, left: 0, right: 300 })
    growIntoBill('b1', pageArrived)
    expect(named()).toEqual(['card-list-item-title', 'bill-amount-total'])
    await trips[0].updated
    expect(named()).toEqual(['bill-title-text', 'bill-total-figure'])
    trips[0].finish()
    await vi.waitFor(() => expect(named()).toEqual([]))
    shrinkIntoRow('b1', pageArrived)
    expect(named()).toEqual(['bill-title-text', 'bill-total-figure'])
    await trips[1].updated
    expect(named()).toEqual(['card-list-item-title', 'bill-amount-total'])
  })

  it('flies nothing to a row scrolled out of the list beside it, which stays where it is', async () => {
    setUp(`<div class="group-split-list">${row()}</div>${page}`)
    document.querySelector('.group-split-list').getBoundingClientRect = () => ({ top: 0, bottom: 600 })
    const outside = document.querySelector('[data-bill-row]')
    outside.getBoundingClientRect = () => ({ top: 700, bottom: 760 })
    outside.scrollIntoView = vi.fn()
    shrinkIntoRow('b1', pageArrived)
    await trips[0].updated
    expect(named()).toEqual([])
    expect(outside.scrollIntoView).not.toHaveBeenCalled()
  })
})
