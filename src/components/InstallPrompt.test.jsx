import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import InstallPrompt from './InstallPrompt'
import { IOS_HINT_DISMISSED_KEY } from '../lib/iosInstallHint'

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  ipadosMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  crios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0 Mobile/15E148 Safari/604.1',
  fxios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/124.0 Mobile/15E148 Safari/605.1.15',
  edgios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/123.0 Mobile/15E148 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0 Mobile Safari/537.36',
}

const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'

function env({ ua, touch = 0, standalone, displayStandalone = false }) {
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true })
  Object.defineProperty(navigator, 'maxTouchPoints', { value: touch, configurable: true })
  if (standalone === undefined) delete navigator.standalone
  else Object.defineProperty(navigator, 'standalone', { value: standalone, configurable: true })
  window.matchMedia = (q) => ({ matches: displayStandalone && q.includes('standalone'), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
}

const banner = () => screen.queryByText(/Add to Home Screen/)

beforeEach(() => localStorage.clear())
afterEach(() => localStorage.clear())

describe('InstallPrompt iOS hint', () => {
  it.each([
    ['iPhone Safari', { ua: UA.iphone, touch: 5 }],
    ['iPad Safari', { ua: UA.ipad, touch: 5 }],
    ['iPadOS reporting Macintosh with touch', { ua: UA.ipadosMac, touch: 5 }],
  ])('shows on %s', (_n, e) => {
    env({ ...e, standalone: false })
    render(<InstallPrompt />)
    expect(banner()).toBeInTheDocument()
    expect(screen.getByText(/Share/)).toBeInTheDocument()
  })

  it('also shows when navigator.standalone is undefined (not installed)', () => {
    env({ ua: UA.iphone, touch: 5, standalone: undefined })
    render(<InstallPrompt />)
    expect(banner()).toBeInTheDocument()
  })

  it.each([
    ['desktop Mac Safari (no touch)', { ua: UA.ipadosMac, touch: 0 }],
    ['desktop Mac Safari (1 touch point)', { ua: UA.ipadosMac, touch: 1 }],
    ['Chrome on iOS', { ua: UA.crios, touch: 5 }],
    ['Firefox on iOS', { ua: UA.fxios, touch: 5 }],
    ['Edge on iOS', { ua: UA.edgios, touch: 5 }],
    ['Android Chrome', { ua: UA.android, touch: 5 }],
  ])('does not show on %s', (_n, e) => {
    env({ ...e, standalone: false })
    render(<InstallPrompt />)
    expect(banner()).not.toBeInTheDocument()
  })

  it('does not show when navigator.standalone is true', () => {
    env({ ua: UA.iphone, touch: 5, standalone: true })
    render(<InstallPrompt />)
    expect(banner()).not.toBeInTheDocument()
  })

  it('does not show when display-mode: standalone matches', () => {
    env({ ua: UA.iphone, touch: 5, standalone: false, displayStandalone: true })
    render(<InstallPrompt />)
    expect(banner()).not.toBeInTheDocument()
  })

  it('dismissing hides it and it stays hidden after remount', async () => {
    env({ ua: UA.iphone, touch: 5, standalone: false })
    const user = userEvent.setup({ delay: null })
    const { unmount } = render(<InstallPrompt />)
    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(banner()).not.toBeInTheDocument()
    expect(localStorage.getItem(IOS_HINT_DISMISSED_KEY)).toBe('1')
    unmount()
    render(<InstallPrompt />)
    expect(banner()).not.toBeInTheDocument()
  })

  it('renders nothing on desktop Chrome until beforeinstallprompt fires', () => {
    env({ ua: DESKTOP_CHROME_UA, touch: 0, standalone: false })
    const { container } = render(<InstallPrompt />)
    expect(banner()).not.toBeInTheDocument()
    expect(container).toBeEmptyDOMElement()
  })

  it('still handles beforeinstallprompt on non-iOS browsers without showing the iOS hint', async () => {
    env({ ua: DESKTOP_CHROME_UA, touch: 0, standalone: false })
    render(<InstallPrompt />)

    const event = new Event('beforeinstallprompt', { cancelable: true })
    event.prompt = vi.fn().mockResolvedValue(undefined)
    event.userChoice = Promise.resolve({ outcome: 'dismissed' })
    window.dispatchEvent(event)

    expect(await screen.findByRole('button', { name: /install/i })).toBeInTheDocument()
    expect(banner()).not.toBeInTheDocument()
  })
})
