import { afterEach, describe, expect, it, vi } from 'vitest'
import { holdLaunch, onceUncovered } from './launchGate'

afterEach(() => {
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('onceUncovered', () => {
  it('calls start once when there is no launch cover in the DOM', async () => {
    const start = vi.fn()
    const cancel = onceUncovered(start)
    await Promise.resolve()
    expect(start).toHaveBeenCalledTimes(1)
    cancel()
  })

  it('waits until the launch cover is removed from the DOM before calling start', async () => {
    const cover = document.createElement('div')
    cover.className = 'launch'
    document.body.appendChild(cover)

    const start = vi.fn()
    onceUncovered(start)
    await Promise.resolve()
    expect(start).not.toHaveBeenCalled()

    cover.remove()
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1))

    // Subsequent DOM changes must not invoke start a second time.
    const extra = document.createElement('div')
    document.body.appendChild(extra)
    extra.remove()
    await Promise.resolve()
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('does not call start after being cancelled before the launch cover leaves', async () => {
    const cover = document.createElement('div')
    cover.className = 'launch'
    document.body.appendChild(cover)

    const start = vi.fn()
    const cancel = onceUncovered(start)
    cancel()
    // Calling cancel twice must be safe.
    cancel()

    cover.remove()
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(start).not.toHaveBeenCalled()
  })

  it('still works cleanly when a holdLaunch release occurs', async () => {
    const release = holdLaunch()
    try {
      const cover = document.createElement('div')
      cover.className = 'launch'
      document.body.appendChild(cover)
      const start = vi.fn()
      onceUncovered(start)
      expect(start).not.toHaveBeenCalled()
      release()
      cover.remove()
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    } finally {
      release()
    }
  })
})
