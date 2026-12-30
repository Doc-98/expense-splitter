import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { takeSeat } from './takeSeat'

const page = (name) => `<div class="app-header"><a class="account-chip">${name}</a></div>`
const circle = () => document.querySelector('.seat-flight')
const picture = () => document.querySelector('.is-picture')
const { animate } = Element.prototype

beforeEach(() => {
  vi.useFakeTimers()
  window.matchMedia = () => ({ matches: false })
  Element.prototype.animate = () => ({})
  document.body.innerHTML = '<div class="door"><span data-seat>?</span></div>'
})
afterEach(() => {
  vi.useRealTimers()
  Element.prototype.animate = animate
  document.body.innerHTML = ''
  delete document.documentElement.dataset.entering
})
// What App does: the old page goes, the new one is there.
function enter(name) {
  takeSeat()
  document.querySelector('.door:not(.is-picture)').remove()
  document.body.insertAdjacentHTML('afterbegin', page(name))
}

describe('your circle becoming the button with your name', () => {
  it('waits for the name, then flies with all of it, and leaves nothing behind', () => {
    enter('…')
    vi.advanceTimersByTime(300)
    expect(circle()).toBeNull()
    expect(picture()).not.toBeNull()
    document.querySelector('.account-chip').textContent = 'Marta'
    vi.advanceTimersByTime(60)
    expect(circle()).toHaveTextContent('Marta')
    vi.advanceTimersByTime(2000)
    expect(circle()).toBeNull()
    expect(picture()).toBeNull()
    expect(document.documentElement.dataset.entering).toBeUndefined()
  })

  it('is one flight, however often it is called', () => {
    takeSeat()
    takeSeat()
    expect(document.querySelectorAll('.is-picture')).toHaveLength(1)
    vi.advanceTimersByTime(3000)
    expect(document.documentElement.dataset.entering).toBeUndefined()
  })

  it('only fades when the name never comes', () => {
    enter('…')
    vi.advanceTimersByTime(1200)
    expect(circle()).toBeNull()
    vi.advanceTimersByTime(2000)
    expect(picture()).toBeNull()
    expect(document.documentElement.dataset.entering).toBeUndefined()
  })

  it.each([
    ['less motion is asked for', () => (window.matchMedia = () => ({ matches: true }))],
    ['the launch animation covers it', () => document.body.insertAdjacentHTML('beforeend', '<div class="launch"></div>')],
  ])('does nothing when %s', (_, given) => {
    given()
    takeSeat()
    expect(picture()).toBeNull()
    expect(document.documentElement.dataset.entering).toBeUndefined()
  })
})
