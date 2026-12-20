import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import OfflineBanner from './OfflineBanner'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import {
  clearAllOfflineData,
  setActiveOfflineUser,
  setCachedOfflineLastUpdated,
  writeOfflineSnapshot,
} from '../lib/offlineDb'
import { hydrateOfflineCachesForUser } from '../lib/offlineHydration'

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value,
  })
}

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser(null)
  setOnline(true)
  setCachedOfflineLastUpdated(null)
})

afterEach(async () => {
  await clearAllOfflineData()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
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
    expect(banner.textContent).toContain('Editing is turned off')
    expect(banner.textContent).not.toContain('no saved data')
    expect(banner.querySelector('svg')).not.toBeNull()

    act(() => {
      setOnline(true)
      window.dispatchEvent(new Event('online'))
    })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('explains when no saved data exists on the device yet without mentioning last updated', () => {
    setOnline(false)
    render(<OfflineBanner />)
    const banner = screen.getByRole('status')
    expect(banner.textContent).toContain('no saved data on this device yet')
    expect(banner.textContent).not.toMatch(/last updated/i)
  })

  it('shows last-updated time hydrated from IndexedDB or written during the current online session', async () => {
    const fiveMinAgo = Date.now() - 5 * 60_000
    await writeOfflineSnapshot('user-a', 'spesa-cache-bill-view', 'bill-1', { a: 1 }, fiveMinAgo)
    await hydrateOfflineCachesForUser('user-a')

    render(<OfflineBanner />)
    act(() => {
      setOnline(false)
      window.dispatchEvent(new Event('offline'))
    })
    expect(screen.getByRole('status').textContent).toContain('last updated 5 min ago')
  })
})
