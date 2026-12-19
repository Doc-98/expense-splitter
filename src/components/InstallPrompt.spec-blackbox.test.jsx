import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import InstallPrompt from './InstallPrompt'

const IOS_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const IPAD_SAFARI_UA =
  'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'
const ANDROID_CHROME_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36'

const originalUA = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgent')
const originalStandalone = Object.getOwnPropertyDescriptor(Navigator.prototype, 'standalone')
const originalMatchMedia = window.matchMedia

function mockEnvironment({ userAgent, standalone = false, displayModeStandalone = false }) {
  Object.defineProperty(navigator, 'userAgent', {
    value: userAgent,
    configurable: true,
  })
  Object.defineProperty(navigator, 'standalone', {
    value: standalone,
    configurable: true,
  })
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query.includes('standalone') ? displayModeStandalone : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})

afterEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  if (originalUA) Object.defineProperty(Navigator.prototype, 'userAgent', originalUA)
  else delete navigator.userAgent
  if (originalStandalone) Object.defineProperty(Navigator.prototype, 'standalone', originalStandalone)
  else delete navigator.standalone
  window.matchMedia = originalMatchMedia
})

describe('InstallPrompt — iOS Safari install hint (black-box spec)', () => {
  it('renders a dismissible banner explaining Share -> Add to Home Screen on iPhone Safari when not standalone', () => {
    mockEnvironment({ userAgent: IOS_SAFARI_UA, standalone: false, displayModeStandalone: false })
    render(<InstallPrompt />)

    expect(screen.getByText(/share/i)).toBeInTheDocument()
    expect(screen.getByText(/add to home screen/i)).toBeInTheDocument()
    const dismissBtn = screen.getByRole('button')
    expect(dismissBtn).toBeInTheDocument()
    expect(dismissBtn.getAttribute('aria-label') || dismissBtn.textContent?.trim()).toBeTruthy()
  })

  it('renders the iOS install hint on iPad Safari when not standalone', () => {
    mockEnvironment({ userAgent: IPAD_SAFARI_UA, standalone: false, displayModeStandalone: false })
    render(<InstallPrompt />)

    expect(screen.getByText(/add to home screen/i)).toBeInTheDocument()
  })

  it('hides the banner when dismissed and persists dismissal across re-renders', async () => {
    mockEnvironment({ userAgent: IOS_SAFARI_UA, standalone: false, displayModeStandalone: false })
    const user = userEvent.setup({ delay: null })

    const { unmount } = render(<InstallPrompt />)
    expect(screen.getByText(/add to home screen/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button'))
    expect(screen.queryByText(/add to home screen/i)).not.toBeInTheDocument()

    unmount()
    render(<InstallPrompt />)
    expect(screen.queryByText(/add to home screen/i)).not.toBeInTheDocument()
  })

  it('does not show the iOS install hint when navigator.standalone is true', () => {
    mockEnvironment({ userAgent: IOS_SAFARI_UA, standalone: true, displayModeStandalone: false })
    render(<InstallPrompt />)

    expect(screen.queryByText(/add to home screen/i)).not.toBeInTheDocument()
  })

  it('does not show the iOS install hint when display-mode: standalone matches', () => {
    mockEnvironment({ userAgent: IOS_SAFARI_UA, standalone: false, displayModeStandalone: true })
    render(<InstallPrompt />)

    expect(screen.queryByText(/add to home screen/i)).not.toBeInTheDocument()
  })

  it('does not show the iOS install hint on desktop Chrome without beforeinstallprompt', () => {
    mockEnvironment({ userAgent: DESKTOP_CHROME_UA, standalone: false, displayModeStandalone: false })
    const { container } = render(<InstallPrompt />)

    expect(screen.queryByText(/add to home screen/i)).not.toBeInTheDocument()
    expect(container).toBeEmptyDOMElement()
  })

  it('does not show the iOS install hint on Android Chrome without beforeinstallprompt', () => {
    mockEnvironment({ userAgent: ANDROID_CHROME_UA, standalone: false, displayModeStandalone: false })
    const { container } = render(<InstallPrompt />)

    expect(screen.queryByText(/add to home screen/i)).not.toBeInTheDocument()
    expect(container).toBeEmptyDOMElement()
  })

  it('still handles beforeinstallprompt on non-iOS browsers without showing the iOS Safari hint', async () => {
    mockEnvironment({ userAgent: DESKTOP_CHROME_UA, standalone: false, displayModeStandalone: false })
    render(<InstallPrompt />)

    const event = new Event('beforeinstallprompt', { cancelable: true })
    event.prompt = vi.fn().mockResolvedValue(undefined)
    event.userChoice = Promise.resolve({ outcome: 'dismissed' })
    window.dispatchEvent(event)

    expect(await screen.findByRole('button', { name: /install/i })).toBeInTheDocument()
    expect(screen.queryByText(/add to home screen/i)).not.toBeInTheDocument()
  })
})
