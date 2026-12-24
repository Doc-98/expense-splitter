import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import LaunchAnimation from './LaunchAnimation'
import { LoadingState } from './Skeleton'
import { isPageLoading } from '../lib/launchGate'

const cover = () => document.querySelector('.launch')
const tick = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  delete Element.prototype.animate
  delete window.matchMedia
})

// jsdom can't animate, so by default this is the still logo.
describe('LaunchAnimation', () => {
  it('covers the app until it is ready, then says so once', async () => {
    let ready = false
    const onDone = vi.fn()
    render(<LaunchAnimation look="split" isReady={() => ready} onDone={onDone} />)
    expect(cover()).toHaveAttribute('data-look', 'still')
    await tick(5000)
    expect(onDone).not.toHaveBeenCalled()
    ready = true
    await tick(100)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('is hidden from screen readers and lets taps through once the page shows', async () => {
    render(<LaunchAnimation look="split" onDone={() => {}} />)
    expect(cover()).toHaveAttribute('aria-hidden', 'true')
    await tick(50)
    expect(cover()).toHaveClass('is-leaving')
  })

  it('stops quietly when unmounted half way', async () => {
    const onDone = vi.fn()
    const { unmount } = render(<LaunchAnimation look="name" isReady={() => false} onDone={onDone} />)
    unmount()
    await tick(1000)
    expect(onDone).not.toHaveBeenCalled()
    expect(cover()).toBeNull()
  })

  it('shows the still logo when the device asks for less motion', () => {
    Element.prototype.animate = vi.fn(() => ({ finished: Promise.resolve(), cancel() {} }))
    window.matchMedia = () => ({ matches: true })
    render(<LaunchAnimation look="split" isReady={() => false} />)
    expect(cover()).toHaveAttribute('data-look', 'still')
  })

  it.each(['split', 'name'])('uncovers the app even if "%s" breaks', async (look) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    Element.prototype.animate = () => {
      throw new Error('no')
    }
    let ready = false
    const onDone = vi.fn()
    render(<LaunchAnimation look={look} isReady={() => ready} onDone={onDone} />)
    await tick(1000)
    expect(onDone).not.toHaveBeenCalled()
    ready = true
    await tick(1000)
    expect(onDone).toHaveBeenCalledTimes(1)
    console.error.mockRestore()
  })
})

it('waits for whatever is loading on the page', () => {
  expect(isPageLoading()).toBe(false)
  const { unmount } = render(<LoadingState label="Loading…" />)
  expect(isPageLoading()).toBe(true)
  unmount()
  expect(isPageLoading()).toBe(false)
})

it("keeps going until the page's last block is in", async () => {
  const page = document.createElement('div')
  page.className = 'page'
  page.append(document.createElement('p'))
  document.body.append(page)
  let finishBlock
  Element.prototype.animate = function () {
    const finished = this.parentElement === page ? new Promise((r) => (finishBlock = r)) : Promise.resolve()
    return { finished, cancel() {} }
  }
  const onDone = vi.fn()
  render(<LaunchAnimation look="split" onDone={onDone} />)
  await tick(1000)
  expect(finishBlock).toBeTypeOf('function')
  expect(onDone).not.toHaveBeenCalled()
  finishBlock()
  await tick(10)
  expect(onDone).toHaveBeenCalledTimes(1)
  page.remove()
})
