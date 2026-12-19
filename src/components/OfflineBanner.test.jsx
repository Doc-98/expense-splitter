import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import OfflineBanner from './OfflineBanner'
import { setCachedOfflineLastUpdated } from '../lib/offlineDb'

const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value,
  })
}

beforeEach(() => {
  setOnline(true)
  setCachedOfflineLastUpdated(null)
})

afterEach(() => {
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  setCachedOfflineLastUpdated(null)
})

describe('OfflineBanner', () => {
  it('renders nothing while online', () => {
    const { container } = render(<OfflineBanner />)
    expect(container.firstChild).toBeNull()
  })

  it('appears immediately when going offline and shows last updated time + non-colour-only icon', () => {
    setCachedOfflineLastUpdated(Date.now() - 5 * 60_000)
    render(<OfflineBanner />)
    expect(screen.queryByRole('status')).toBeNull()

    act(() => {
      setOnline(false)
      window.dispatchEvent(new Event('offline'))
    })

    const banner = screen.getByRole('status')
    expect(banner).toHaveClass('status-offline')
    expect(banner.textContent).toContain("You're offline")
    expect(banner.textContent).toContain('last updated 5 min ago')
    expect(banner.querySelector('svg')).not.toBeNull()

    act(() => {
      setOnline(true)
      window.dispatchEvent(new Event('online'))
    })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('explains when no saved data exists on the device yet', () => {
    setOnline(false)
    render(<OfflineBanner />)
    const banner = screen.getByRole('status')
    expect(banner.textContent).toContain('no saved data on this device yet')
  })
})
