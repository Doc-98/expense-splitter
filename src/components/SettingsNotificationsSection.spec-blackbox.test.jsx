import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { CurrencyProvider } from '../context/CurrencyProvider'
import SettingsNotificationsSection from './SettingsNotificationsSection'

const mockUseAuth = vi.fn()
const mockUseOnlineStatus = vi.fn()
const mockGetPushEnvironment = vi.fn()
const mockGetCurrentDeviceEndpoint = vi.fn()
const mockFetchNotificationSettings = vi.fn()
const mockSaveNotificationPreferences = vi.fn()
const mockSubscribeCurrentDevice = vi.fn()
const mockUnsubscribeCurrentDevice = vi.fn()
const mockRemovePushSubscription = vi.fn()
const mockSendTestPush = vi.fn()

vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => mockUseAuth() }))
vi.mock('../lib/onlineStatus', () => ({
  OFFLINE_READ_ONLY_MESSAGE: "You're offline — reconnect to make changes.",
  useOnlineStatus: () => mockUseOnlineStatus(),
}))
vi.mock('../lib/pushNotifications', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    getPushEnvironment: (...args) => mockGetPushEnvironment(...args),
    getCurrentDeviceEndpoint: (...args) => mockGetCurrentDeviceEndpoint(...args),
    fetchNotificationSettings: (...args) => mockFetchNotificationSettings(...args),
    saveNotificationPreferences: (...args) => mockSaveNotificationPreferences(...args),
    subscribeCurrentDevice: (...args) => mockSubscribeCurrentDevice(...args),
    unsubscribeCurrentDevice: (...args) => mockUnsubscribeCurrentDevice(...args),
    removePushSubscription: (...args) => mockRemovePushSubscription(...args),
    sendTestPush: (...args) => mockSendTestPush(...args),
  }
})

const DEFAULT_PREFS = {
  bills_enabled: true,
  payments_enabled: true,
  subscriptions_enabled: true,
  budget_alerts_enabled: true,
  content_privacy: 'private',
  quiet_hours_enabled: false,
  quiet_hours_start: '22:00',
  quiet_hours_end: '08:00',
}

function renderSection() {
  return render(
    <MemoryRouter>
      <CurrencyProvider>
        <SettingsNotificationsSection />
      </CurrencyProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  localStorage.clear()
  mockUseAuth.mockReset().mockReturnValue({ user: { id: 'user-me' } })
  mockUseOnlineStatus.mockReset().mockReturnValue({ isOnline: true, online: true })
  mockGetPushEnvironment.mockReset().mockReturnValue({
    supported: true,
    configured: true,
    permission: 'granted',
    isStandalone: true,
    needsInstall: false,
  })
  mockGetCurrentDeviceEndpoint.mockReset().mockResolvedValue('https://push.example/this-device')
  mockFetchNotificationSettings.mockReset().mockResolvedValue({
    preferences: { ...DEFAULT_PREFS },
    subscriptions: [
      {
        id: 'sub-1',
        endpoint: 'https://push.example/this-device',
        device_label: 'Phone',
      },
    ],
  })
  mockSaveNotificationPreferences.mockReset().mockImplementation(async (_uid, prefs) => prefs)
  mockSubscribeCurrentDevice.mockReset().mockResolvedValue({
    id: 'sub-1',
    endpoint: 'https://push.example/this-device',
    device_label: 'Phone',
  })
  mockUnsubscribeCurrentDevice.mockReset().mockResolvedValue(undefined)
  mockRemovePushSubscription.mockReset().mockResolvedValue(undefined)
  mockSendTestPush.mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  localStorage.clear()
  vi.useRealTimers()
})

describe('SettingsNotificationsSection', () => {
  it('hides detail controls when no devices have notifications enabled', async () => {
    mockGetCurrentDeviceEndpoint.mockResolvedValue(null)
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: { ...DEFAULT_PREFS },
      subscriptions: [],
    })

    renderSection()

    await screen.findByRole('checkbox', { name: /this device|notifications/i })
    const quiet = screen.queryByText(/Quiet hours/i)
    expect(quiet === null || quiet.closest('[inert]') !== null).toBe(true)
  })

  it('keeps detail controls visible when this device is off but another device gets notifications', async () => {
    mockGetCurrentDeviceEndpoint.mockResolvedValue(null)
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: { ...DEFAULT_PREFS, quiet_hours_enabled: true },
      subscriptions: [
        {
          id: 'sub-other',
          endpoint: 'https://push.example/tablet',
          device_label: 'Tablet',
        },
      ],
    })

    renderSection()

    const quiet = await screen.findByText(/Quiet hours/i)
    expect(quiet.closest('[inert]')).toBeNull()
  })

  it('steps quiet hours by the hour and wraps 23:00 + to 00:00', async () => {
    const user = userEvent.setup()
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: {
        ...DEFAULT_PREFS,
        quiet_hours_enabled: true,
        quiet_hours_start: '23:00',
        quiet_hours_end: '07:00',
      },
      subscriptions: [
        {
          id: 'sub-1',
          endpoint: 'https://push.example/this-device',
          device_label: 'Phone',
        },
      ],
    })

    renderSection()

    const startInput = await screen.findByLabelText('Quiet hours start')
    expect(startInput).toHaveValue('23:00')
    await user.click(screen.getByRole('button', { name: 'Quiet hours start, an hour later' }))
    expect(startInput).toHaveValue('00:00')

    await user.click(screen.getByRole('button', { name: 'Quiet hours start, an hour earlier' }))
    expect(startInput).toHaveValue('23:00')
  })

  it('coalesces rapid quiet hours taps into a single save', async () => {
    vi.useFakeTimers()
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: {
        ...DEFAULT_PREFS,
        quiet_hours_enabled: true,
        quiet_hours_start: '21:00',
        quiet_hours_end: '07:00',
      },
      subscriptions: [
        {
          id: 'sub-1',
          endpoint: 'https://push.example/this-device',
          device_label: 'Phone',
        },
      ],
    })

    renderSection()

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    const startPlus = screen.getByRole('button', { name: 'Quiet hours start, an hour later' })
    fireEvent.click(startPlus)
    fireEvent.click(startPlus)
    fireEvent.click(startPlus)

    expect(mockSaveNotificationPreferences).not.toHaveBeenCalled()

    await act(async () => {
      vi.advanceTimersByTime(1500)
    })

    expect(mockSaveNotificationPreferences).toHaveBeenCalledTimes(1)
    const savedArg = mockSaveNotificationPreferences.mock.calls[0].find(
      (arg) => arg && typeof arg === 'object' && 'quiet_hours_start' in arg,
    )
    expect(savedArg).toEqual(expect.objectContaining({ quiet_hours_start: '00:00' }))
  })

  it('flushes a pending quiet hours save immediately on unmount', async () => {
    vi.useFakeTimers()
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: {
        ...DEFAULT_PREFS,
        quiet_hours_enabled: true,
        quiet_hours_start: '22:00',
        quiet_hours_end: '07:00',
      },
      subscriptions: [
        {
          id: 'sub-1',
          endpoint: 'https://push.example/this-device',
          device_label: 'Phone',
        },
      ],
    })

    const { unmount } = renderSection()

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    const startPlus = screen.getByRole('button', { name: 'Quiet hours start, an hour later' })
    fireEvent.click(startPlus)
    expect(mockSaveNotificationPreferences).not.toHaveBeenCalled()

    unmount()
    await act(async () => {
      await Promise.resolve()
    })

    expect(mockSaveNotificationPreferences).toHaveBeenCalledTimes(1)
    const savedArg = mockSaveNotificationPreferences.mock.calls[0].find(
      (arg) => arg && typeof arg === 'object' && 'quiet_hours_start' in arg,
    )
    expect(savedArg).toEqual(expect.objectContaining({ quiet_hours_start: '23:00' }))
  })

  it('disables mutating controls when offline', async () => {
    mockUseOnlineStatus.mockReturnValue({ isOnline: false, online: false })
    renderSection()

    const checkboxes = await screen.findAllByRole('checkbox')
    expect(checkboxes.length).toBeGreaterThan(0)
    for (const box of checkboxes) {
      expect(box).toBeDisabled()
    }
  })
})
