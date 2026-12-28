import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  canGrow,
  closePage,
  growIntoBill,
  growsOn,
  isTravelling,
  openPage,
  pageArrived,
  shrinkIntoRow,
  travelEnded,
} from './pageGrowth'
import { setPageOpening } from './pageOpening'

let trips
let ready
let reducedMotion
let wideScreen

function mockMatchMedia() {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches:
      (query.includes('prefers-reduced-motion') && reducedMotion) ||
      (query === '(min-width: 1024px)' && wideScreen),
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

function makeBillMarkup(id, { inView = true, showTotal = true } = {}) {
  const row = document.createElement('a')
  row.setAttribute('data-bill-row', id)
  row.setAttribute('data-bill-id', id)
  const title = document.createElement('span')
  title.setAttribute('data-fly', 'bill.title')
  title.textContent = `Bill ${id}`
  row.appendChild(title)
  if (showTotal) {
    const total = document.createElement('span')
    total.setAttribute('data-fly', 'bill.total')
    total.textContent = '€12.50'
    row.appendChild(total)
  }
  const rect = inView
    ? { top: 100, bottom: 160, left: 0, right: 320, width: 320, height: 60 }
    : { top: -500, bottom: -440, left: 0, right: 320, width: 320, height: 60 }
  row.getBoundingClientRect = () => rect
  row.scrollIntoView = vi.fn()
  title.getBoundingClientRect = () => rect
  return { row, title }
}

function hasTravelAttrs() {
  return [...document.documentElement.attributes].some((a) => a.name.startsWith('data-travel'))
}

beforeEach(() => {
  trips = []
  ready = null
  reducedMotion = false
  wideScreen = false
  mockMatchMedia()
  document.startViewTransition = (update) => {
    const trip = { updated: update() }
    trip.finished = new Promise((resolve) => {
      trip.finish = resolve
    })
    trips.push(trip)
    return { ready: ready ?? Promise.reject(new Error('skipped')), finished: trip.finished }
  }
  document.body.innerHTML = ['a', 'b']
    .map(
      (id) =>
        `<a data-group-card="${id}"><span class="card-list-item-title" data-fly="group.title">${id}</span></a>`
    )
    .join('')
})

afterEach(async () => {
  trips.forEach((t) => t.finish())
  await new Promise((resolve) => setTimeout(resolve))
  delete document.startViewTransition
  delete window.matchMedia
  document.body.innerHTML = ''
  localStorage.clear()
  for (const attr of [...document.documentElement.attributes]) {
    if (attr.name.startsWith('data-travel')) document.documentElement.removeAttribute(attr.name)
  }
  vi.restoreAllMocks()
})

describe('pageGrowth (black-box)', () => {
  describe('canGrow and growsOn', () => {
    it('returns true when View Transitions exist and motion is allowed', () => {
      expect(canGrow()).toBe(true)
    })

    it('returns false when document.startViewTransition is missing', () => {
      delete document.startViewTransition
      expect(canGrow()).toBe(false)
      expect(growsOn({ button: 0, detail: 1 })).toBe(false)
    })

    it('returns false when prefers-reduced-motion: reduce matches', () => {
      reducedMotion = true
      mockMatchMedia()
      expect(canGrow()).toBe(false)
      expect(growsOn({ button: 0, detail: 1 })).toBe(false)
    })

    it('allows only a plain pointer click in growsOn(event)', () => {
      expect(growsOn({ button: 0, detail: 1 })).toBe(true)
      expect(growsOn({ button: 0, detail: 1, metaKey: true })).toBe(false)
      expect(growsOn({ button: 0, detail: 1, ctrlKey: true })).toBe(false)
      expect(growsOn({ button: 0, detail: 1, shiftKey: true })).toBe(false)
      expect(growsOn({ button: 0, detail: 1, altKey: true })).toBe(false)
      expect(growsOn({ button: 1, detail: 1 })).toBe(false)
      expect(growsOn({ button: 2, detail: 1 })).toBe(false)
      expect(growsOn({ button: 0, detail: 1, defaultPrevented: true })).toBe(false)
      expect(growsOn({ button: 0, detail: 0 })).toBe(false)
    })
  })

  describe('opening and closing pages', () => {
    it('calls changePage once for openPage and closePage and tracks travel lifecycle', async () => {
      setPageOpening('along')
      const changePage = vi.fn()
      openPage('group', changePage, 'a')
      expect(changePage).toHaveBeenCalledTimes(1)
      expect(isTravelling()).toBe(true)

      pageArrived()
      await Promise.resolve()
      trips[0].finish()
      await travelEnded()
      expect(isTravelling()).toBe(false)

      const closeChange = vi.fn()
      closePage('group', closeChange, 'a')
      expect(closeChange).toHaveBeenCalledTimes(1)
      pageArrived()
      trips[1].finish()
      await travelEnded()
      expect(isTravelling()).toBe(false)
    })

    it('drops overlapping calls when a page is already about to change', async () => {
      const first = vi.fn()
      const second = vi.fn()
      openPage('group', first, 'a')
      openPage('group', second, 'b')
      expect(first).toHaveBeenCalledTimes(1)
      expect(second).not.toHaveBeenCalled()

      // Even a different kind of move should be dropped while waiting for the first page change
      const third = vi.fn()
      closePage('group', third, 'a')
      const fourth = vi.fn()
      growIntoBill('b1', fourth)
      const fifth = vi.fn()
      shrinkIntoRow('b1', fifth)
      expect(third).not.toHaveBeenCalled()
      expect(fourth).not.toHaveBeenCalled()
      expect(fifth).not.toHaveBeenCalled()

      pageArrived()
      trips[0].finish()
      await travelEnded()
    })

    it('cleans up data-travel* attributes and view-transition-name when a new page interrupts a moving one', async () => {
      const setPropertySpy = vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty')
      const removePropertySpy = vi.spyOn(CSSStyleDeclaration.prototype, 'removeProperty')

      const firstChange = vi.fn()
      openPage('group', firstChange, 'a')
      pageArrived()
      // First transition is still running (trip 0 not finished yet)
      expect(isTravelling()).toBe(true)

      const secondChange = vi.fn()
      openPage('group', secondChange, 'b')
      expect(secondChange).toHaveBeenCalledTimes(1)
      pageArrived()
      trips.forEach((t) => t.finish())
      await travelEnded()

      expect(hasTravelAttrs()).toBe(false)
      const anyLeftoverName = [...document.querySelectorAll('*')].some((el) =>
        el.style?.getPropertyValue?.('view-transition-name')
      )
      expect(anyLeftoverName).toBe(false)
      // If view-transition-name was set during travel, verify it was also removed
      const setNames = setPropertySpy.mock.calls.filter(([prop]) => prop === 'view-transition-name')
      if (setNames.length > 0) {
        const removedNames = removePropertySpy.mock.calls.filter(
          ([prop]) => prop === 'view-transition-name'
        )
        expect(removedNames.length).toBeGreaterThanOrEqual(setNames.length)
      }
    })

    it('calls changePage directly even without View Transitions', () => {
      delete document.startViewTransition
      const changePage = vi.fn()
      openPage('group', changePage, 'a')
      expect(changePage).toHaveBeenCalledTimes(1)

      const billChange = vi.fn()
      growIntoBill('b1', billChange)
      expect(billChange).toHaveBeenCalledTimes(1)
    })
  })

  describe('bills on narrow and wide screens', () => {
    it('grows and shrinks a bill on wide screens (>= 1024px) too', async () => {
      wideScreen = true
      mockMatchMedia()
      const { row } = makeBillMarkup('b1', { inView: true })
      document.body.appendChild(row)

      const openChange = vi.fn()
      growIntoBill('b1', openChange)
      expect(openChange).toHaveBeenCalledTimes(1)
      expect(trips).toHaveLength(1)
      pageArrived()
      trips[0].finish()
      await travelEnded()

      const closeChange = vi.fn()
      shrinkIntoRow('b1', closeChange)
      expect(closeChange).toHaveBeenCalledTimes(1)
      expect(trips).toHaveLength(2)
      pageArrived()
      trips[1].finish()
      await travelEnded()
    })

    it('still grows a bill when the page opening setting is "sheet" or "side"', async () => {
      setPageOpening('sheet')
      const { row } = makeBillMarkup('b1', { inView: true })
      document.body.appendChild(row)

      const changeSheet = vi.fn()
      growIntoBill('b1', changeSheet)
      expect(changeSheet).toHaveBeenCalledTimes(1)
      expect(trips).toHaveLength(1)
      pageArrived()
      trips[0].finish()
      await travelEnded()

      setPageOpening('side')
      const changeSide = vi.fn()
      growIntoBill('b1', changeSide)
      expect(changeSide).toHaveBeenCalledTimes(1)
      expect(trips).toHaveLength(2)
      pageArrived()
      trips[1].finish()
      await travelEnded()
    })

    it('fades cleanly without flying a row name when the bill row is scrolled out of view on shrink', async () => {
      const setPropertySpy = vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty')
      const { row } = makeBillMarkup('b1', { inView: false })
      document.body.appendChild(row)

      const closeChange = vi.fn()
      shrinkIntoRow('b1', closeChange)
      expect(closeChange).toHaveBeenCalledTimes(1)
      const flewName = setPropertySpy.mock.calls.some(([prop]) => prop === 'view-transition-name')
      expect(flewName).toBe(false)

      pageArrived()
      trips.forEach((t) => t.finish())
      await travelEnded()
    })

    it('handles a bill row without a total element (only name flies)', async () => {
      const { row } = makeBillMarkup('b2', { inView: true, showTotal: false })
      document.body.appendChild(row)

      const openChange = vi.fn()
      expect(() => growIntoBill('b2', openChange)).not.toThrow()
      expect(openChange).toHaveBeenCalledTimes(1)
      pageArrived()
      trips.forEach((t) => t.finish())
      await travelEnded()
    })
  })
})
