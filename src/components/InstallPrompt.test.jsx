import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import InstallPrompt from './InstallPrompt'
import { IOS_HINT_DISMISSED_KEY } from '../lib/iosInstallHint'

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const DESKTOP_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0 Safari/537.36'

function setEnv({ userAgent, standalone }) {
  Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true })
  Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true })
  Object.defineProperty(navigator, 'standalone', { value: standalone, configurable: true })
}

beforeEach(() => {
  localStorage.clear()
  window.matchMedia = () => ({ matches: false })
})
afterEach(() => {
  delete navigator.standalone
})

describe('InstallPrompt on iOS Safari', () => {
  it('explains Share -> Add to Home Screen, and dismissal sticks', async () => {
    setEnv({ userAgent: IPHONE_SAFARI, standalone: false })
    const user = userEvent.setup({ delay: null })
    const { unmount } = render(<InstallPrompt />)
    expect(screen.getByText(/Tap Share/)).toBeInTheDocument()
    expect(screen.getByText(/Add to Home Screen/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText(/Tap Share/)).not.toBeInTheDocument()
    expect(localStorage.getItem(IOS_HINT_DISMISSED_KEY)).toBe('1')

    unmount()
    render(<InstallPrompt />)
    expect(screen.queryByText(/Tap Share/)).not.toBeInTheDocument()
  })

  it('stays hidden when already running as an installed app', () => {
    setEnv({ userAgent: IPHONE_SAFARI, standalone: true })
    render(<InstallPrompt />)
    expect(screen.queryByText(/Tap Share/)).not.toBeInTheDocument()
  })

  it('stays hidden outside iOS Safari', () => {
    setEnv({ userAgent: DESKTOP_CHROME, standalone: false })
    render(<InstallPrompt />)
    expect(screen.queryByText(/Tap Share/)).not.toBeInTheDocument()
  })
})
