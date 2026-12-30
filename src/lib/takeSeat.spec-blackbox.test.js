import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { takeSeat } from './takeSeat'

const originalMatchMedia = window.matchMedia
const originalAnimate = Element.prototype.animate
const originalRaf = window.requestAnimationFrame

function mockReducedMotion(matches) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

function makeSeat() {
  const door = document.createElement('div')
  door.className = 'door'
  const seat = document.createElement('span')
  seat.setAttribute('data-seat', '')
  seat.textContent = 'M'
  seat.getBoundingClientRect = () => ({ left: 100, top: 200, width: 44, height: 44, right: 144, bottom: 244 })
  door.appendChild(seat)
  document.body.appendChild(door)
  return { door, seat }
}

function makeHeaderChip(label = 'Marta') {
  const header = document.createElement('header')
  header.className = 'app-header'
  const chip = document.createElement('button')
  chip.className = 'account-chip'
  chip.textContent = label
  chip.getBoundingClientRect = () => ({ left: 260, top: 16, width: 64, height: 44, right: 324, bottom: 60 })
  header.appendChild(chip)
  document.body.appendChild(header)
  return { header, chip }
}

function isHidden(el) {
  const style = window.getComputedStyle(el)
  return style.visibility === 'hidden' || style.opacity === '0'
}

beforeEach(() => {
  vi.useFakeTimers()
  mockReducedMotion(false)
  window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0)
  Element.prototype.animate = vi.fn(() => {
    const anim = {
      finished: new Promise(() => {}),
      cancel: vi.fn(),
      finish: vi.fn(),
      onfinish: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }
    return anim
  })
})

afterEach(() => {
  document.body.innerHTML = ''
  window.matchMedia = originalMatchMedia
  Element.prototype.animate = originalAnimate
  window.requestAnimationFrame = originalRaf
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('takeSeat', () => {
  it('does nothing when there is no door or seat', () => {
    const { chip } = makeHeaderChip()
    expect(() => takeSeat()).not.toThrow()
    vi.advanceTimersByTime(5000)
    expect(isHidden(chip)).toBe(false)
  })

  it('skips the flight and keeps the header chip visible with reduced motion', () => {
    mockReducedMotion(true)
    const { door } = makeSeat()
    takeSeat()
    door.remove()
    const { chip } = makeHeaderChip()
    vi.advanceTimersByTime(5000)
    expect(isHidden(chip)).toBe(false)
    expect(Element.prototype.animate).not.toHaveBeenCalled()
  })

  it('brings the header chip back even if the animation never finishes', async () => {
    const { door } = makeSeat()
    takeSeat()
    door.remove()
    const { chip } = makeHeaderChip()

    await vi.advanceTimersByTimeAsync(10_000)
    expect(isHidden(chip)).toBe(false)
  })

  it('brings the header chip back even when the chip appears late', async () => {
    const { door } = makeSeat()
    takeSeat()
    door.remove()

    await vi.advanceTimersByTimeAsync(800)
    const { chip } = makeHeaderChip('Marta')

    await vi.advanceTimersByTimeAsync(10_000)
    expect(isHidden(chip)).toBe(false)
  })

  it('cleans up cleanly and leaves no stray hidden chip if the chip never appears', async () => {
    const { door } = makeSeat()
    takeSeat()
    door.remove()

    await vi.advanceTimersByTimeAsync(15_000)
    const { chip } = makeHeaderChip('Marta')
    expect(isHidden(chip)).toBe(false)
  })

  it('reveals the chip and removes any flying clone after the animation completes', async () => {
    let finishAnim
    Element.prototype.animate = vi.fn(() => {
      const anim = {
        finished: new Promise((resolve) => {
          finishAnim = resolve
        }),
        cancel: vi.fn(),
        onfinish: null,
        addEventListener: vi.fn((type, fn) => {
          if (type === 'finish') finishAnim = fn
        }),
        removeEventListener: vi.fn(),
      }
      return anim
    })

    const initialBodyChildren = document.body.children.length
    const { door } = makeSeat()
    takeSeat()
    door.remove()
    const { chip } = makeHeaderChip('Marta')

    await vi.advanceTimersByTimeAsync(50)
    if (finishAnim) finishAnim()
    await vi.advanceTimersByTimeAsync(5000)

    expect(isHidden(chip)).toBe(false)
    // Only the header should remain beyond the initial body children.
    expect(document.body.children.length).toBe(initialBodyChildren + 1)
  })
})
