import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import SecretSettingsSection from './SecretSettingsSection'

const LOOK_KEY = 'spesa-launch-look'
const JUST_FOUND_TEXT = 'You found the secret settings. They stay under Help and updates on this device.'
const REDUCED_MOTION_TEXT = 'Your device is set to reduce motion, so Spesa opens with the still logo instead.'

function mockReducedMotion(reduced) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }))
}

function installAnimateStub() {
  const calls = []
  const original = Element.prototype.animate
  Element.prototype.animate = function animate(keyframes, options) {
    let resolve
    let reject
    let settled = false
    const finished = new Promise((res, rej) => {
      resolve = () => {
        if (!settled) {
          settled = true
          res()
        }
      }
      reject = (e) => {
        if (!settled) {
          settled = true
          rej(e)
        }
      }
    })
    finished.catch(() => {})
    const cancel = vi.fn(() => {
      if (!settled) {
        reject(new DOMException('aborted', 'AbortError'))
      }
    })
    calls.push({ el: this, keyframes, options, cancel, resolve, reject, isSettled: () => settled })
    return { finished, cancel, play: vi.fn(), pause: vi.fn(), finish: resolve }
  }
  return {
    calls,
    restore() {
      if (original === undefined) delete Element.prototype.animate
      else Element.prototype.animate = original
    },
  }
}

function blockStorage() {
  const refuse = () => {
    throw new DOMException('The operation is insecure.', 'SecurityError')
  }
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(refuse)
}

let animateStub

beforeEach(() => {
  localStorage.clear()
  mockReducedMotion(false)
  animateStub = installAnimateStub()
})

afterEach(() => {
  cleanup()
  animateStub.restore()
  vi.restoreAllMocks()
})

describe('SecretSettingsSection', () => {
  it('shows the just-found message only when justFound is true', () => {
    const { rerender } = render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)
    expect(screen.queryByText(JUST_FOUND_TEXT)).not.toBeInTheDocument()

    rerender(<SecretSettingsSection justFound={true} onHide={vi.fn()} />)
    expect(screen.getByText(JUST_FOUND_TEXT)).toBeInTheDocument()
  })

  it('shows "Opening animation" with "The split" pressed by default', () => {
    render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)
    expect(screen.getByText('Opening animation')).toBeInTheDocument()

    const splitBtn = screen.getByRole('button', { name: 'The split' })
    const nameBtn = screen.getByRole('button', { name: 'The name' })
    expect(splitBtn).toHaveAttribute('aria-pressed', 'true')
    expect(nameBtn).toHaveAttribute('aria-pressed', 'false')
  })

  it('reflects the stored look (falling back to "The split" for unknown values)', () => {
    localStorage.setItem(LOOK_KEY, 'name')
    const { unmount } = render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'The name' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'The split' })).toHaveAttribute('aria-pressed', 'false')
    unmount()

    localStorage.setItem(LOOK_KEY, 'bogus')
    render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'The split' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'The name' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('saves the picked look and plays it straight away, including when re-picking the active one', () => {
    render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)

    const nameBtn = screen.getByRole('button', { name: 'The name' })
    fireEvent.click(nameBtn)

    expect(localStorage.getItem(LOOK_KEY)).toBe('name')
    expect(nameBtn).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'The split' })).toHaveAttribute('aria-pressed', 'false')
    let launches = document.body.querySelectorAll('.launch')
    expect(launches).toHaveLength(1)
    expect(launches[0]).toHaveAttribute('data-look', 'name')

    // Re-picking the already selected look restarts/plays it again
    const firstLaunch = launches[0]
    fireEvent.click(nameBtn)
    launches = document.body.querySelectorAll('.launch')
    expect(launches).toHaveLength(1)
    expect(launches[0]).toHaveAttribute('data-look', 'name')
    expect(launches[0]).not.toBe(firstLaunch)
  })

  it('switches to the other look immediately while one is playing, keeping at most one overlay', () => {
    render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'The split' }))
    expect(document.body.querySelectorAll('.launch')).toHaveLength(1)
    expect(document.body.querySelector('.launch')).toHaveAttribute('data-look', 'split')

    fireEvent.click(screen.getByRole('button', { name: 'The name' }))
    const launches = document.body.querySelectorAll('.launch')
    expect(launches).toHaveLength(1)
    expect(launches[0]).toHaveAttribute('data-look', 'name')
    expect(localStorage.getItem(LOOK_KEY)).toBe('name')
    expect(animateStub.calls.some((c) => c.cancel.mock.calls.length > 0)).toBe(true)
  })

  it('explains reduced motion only when prefers-reduced-motion is on', () => {
    const { unmount } = render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)
    expect(screen.queryByText(REDUCED_MOTION_TEXT)).not.toBeInTheDocument()
    unmount()

    mockReducedMotion(true)
    render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)
    expect(screen.getByText(REDUCED_MOTION_TEXT)).toBeInTheDocument()
  })

  it('saves how pages open, "Comes along" unless changed', () => {
    const { unmount } = render(<SecretSettingsSection onHide={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Comes along' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'Sheet' }))
    expect(localStorage.getItem('spesa-page-opening')).toBe('sheet')
    expect(screen.getByText(/comes up from the bottom/)).toBeInTheDocument()
    unmount()

    render(<SecretSettingsSection onHide={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Sheet' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Slide' }))
    expect(localStorage.getItem('spesa-page-opening')).toBe('side')
  })

  it.each([
    ['Record a payment', 'spesa-payment-look', 'Face to face', [['Slip', 'slip'], ['Circle', 'circle']]],
    ['History', 'spesa-history-look', 'By month', [['Till roll', 'roll']]],
  ])('saves how %s looks', (_page, key, usual, others) => {
    const { unmount } = render(<SecretSettingsSection onHide={vi.fn()} />)
    expect(screen.getByRole('button', { name: usual })).toHaveAttribute('aria-pressed', 'true')
    for (const [label, value] of others) {
      fireEvent.click(screen.getByRole('button', { name: label }))
      expect(localStorage.getItem(key)).toBe(value)
      expect(screen.getByRole('button', { name: usual })).toHaveAttribute('aria-pressed', 'false')
    }
    unmount()

    render(<SecretSettingsSection onHide={vi.fn()} />)
    expect(screen.getByRole('button', { name: others.at(-1)[0] })).toHaveAttribute('aria-pressed', 'true')
  })

  it('calls onHide when "Hide secret settings" is clicked', () => {
    const onHide = vi.fn()
    render(<SecretSettingsSection justFound={false} onHide={onHide} />)

    fireEvent.click(screen.getByRole('button', { name: 'Hide secret settings' }))
    expect(onHide).toHaveBeenCalledTimes(1)
  })

  it('does not throw when localStorage is blocked', () => {
    blockStorage()
    expect(() => render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)).not.toThrow()
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'The name' }))).not.toThrow()
    act(() => {})
  })
})
