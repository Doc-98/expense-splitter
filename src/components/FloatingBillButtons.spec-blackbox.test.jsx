import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import FloatingBillButtons from './FloatingBillButtons'

const originalMatchMedia = window.matchMedia
const originalScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY')
const originalPageYOffset = Object.getOwnPropertyDescriptor(window, 'pageYOffset')
const originalScrollTop = Object.getOwnPropertyDescriptor(document.documentElement, 'scrollTop')
const originalInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth')
const originalRaf = window.requestAnimationFrame

function setScrollY(y) {
  Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: y })
  Object.defineProperty(window, 'pageYOffset', { configurable: true, writable: true, value: y })
  Object.defineProperty(document.documentElement, 'scrollTop', { configurable: true, writable: true, value: y })
  fireEvent.scroll(window)
}

function setPhoneViewport(isPhone) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: isPhone ? 375 : 1024 })
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: isPhone && query.includes('max-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

afterEach(() => {
  window.matchMedia = originalMatchMedia
  window.requestAnimationFrame = originalRaf
  if (originalScrollY) Object.defineProperty(window, 'scrollY', originalScrollY)
  if (originalPageYOffset) Object.defineProperty(window, 'pageYOffset', originalPageYOffset)
  if (originalScrollTop) Object.defineProperty(document.documentElement, 'scrollTop', originalScrollTop)
  if (originalInnerWidth) Object.defineProperty(window, 'innerWidth', originalInnerWidth)
})

function renderButtons() {
  return render(
    <MemoryRouter>
      <FloatingBillButtons groupId="g1" />
    </MemoryRouter>
  )
}

function getWrapper() {
  const buttons = screen.getAllByRole('button')
  return buttons[0]?.closest('div, nav, aside') ?? null
}

describe('FloatingBillButtons scroll behaviour on phones', () => {
  it('steps aside on scroll down and returns on scroll up or near top', () => {
    window.requestAnimationFrame = (cb) => {
      cb(0)
      return 1
    }
    setPhoneViewport(true)
    setScrollY(0)
    renderButtons()

    const wrapper = getWrapper()
    expect(wrapper).not.toBeNull()
    const initialClass = wrapper.className

    act(() => setScrollY(300))
    const downClass = wrapper.className
    expect(downClass).not.toBe(initialClass)

    act(() => setScrollY(120))
    expect(wrapper.className).toBe(initialClass)

    act(() => setScrollY(400))
    expect(wrapper.className).not.toBe(initialClass)

    act(() => setScrollY(10))
    expect(wrapper.className).toBe(initialClass)
  })

  it('stays visible when one of the buttons has keyboard focus during scroll down', () => {
    window.requestAnimationFrame = (cb) => {
      cb(0)
      return 1
    }
    setPhoneViewport(true)
    setScrollY(0)
    renderButtons()

    const buttons = screen.getAllByRole('button')
    const wrapper = getWrapper()
    const initialClass = wrapper.className

    act(() => buttons[0].focus())
    act(() => setScrollY(350))
    expect(wrapper.className).toBe(initialClass)
  })
})
