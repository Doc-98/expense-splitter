import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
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
      <SettingsNotificationsSection />
    </MemoryRouter>
  )
}

describe('SettingsNotificationsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseAuth.mockReturnValue({ user: { id: 'u1' } })
    mockUseOnlineStatus.mockReturnValue({ isOnline: true })
    mockGetPushEnvironment.mockReturnValue({
      configured: true,
      supported: true,
      isIosNonStandalone: false,
      permission: 'default',
    })
    mockGetCurrentDeviceEndpoint.mockResolvedValue(null)
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: { ...DEFAULT_PREFS },
      subscriptions: [],
    })
    mockSaveNotificationPreferences.mockImplementation((_sb, _uid, next) => Promise.resolve(next))
  })

  it('shows calm unconfigured notice when VAPID key is missing', async () => {
    mockGetPushEnvironment.mockReturnValue({
      configured: false,
      supported: true,
      isIosNonStandalone: false,
      permission: 'default',
    })
    renderSection()
    expect(await screen.findByText(/aren’t configured on this deployment/i)).toBeInTheDocument()
  })

  it('shows Add to Home Screen guide on non-standalone iOS Safari', async () => {
    mockGetPushEnvironment.mockReturnValue({
      configured: true,
      supported: false,
      isIosNonStandalone: true,
      permission: 'unsupported',
    })
    renderSection()
    expect(await screen.findByText(/Add to Home Screen/i)).toBeInTheDocument()
  })

  it('shows blocked notice when browser permission is denied', async () => {
    mockGetPushEnvironment.mockReturnValue({
      configured: true,
      supported: true,
      isIosNonStandalone: false,
      permission: 'denied',
    })
    renderSection()
    expect(await screen.findByText(/Notifications are blocked/i)).toBeInTheDocument()
  })

  it('enables notifications, lists subscribed devices, sends test, and updates privacy preview', async () => {
    const user = userEvent.setup()
    mockSubscribeCurrentDevice.mockResolvedValue({
      id: 'sub-1',
      endpoint: 'https://push.example/dev-1',
      deviceLabel: 'Chrome on Android',
    })
    mockSendTestPush.mockResolvedValue({ ok: true, sent: 1 })

    renderSection()
    const enableBtn = await screen.findByRole('button', { name: 'Enable notifications' })
    expect(screen.getByText('New bill added')).toBeInTheDocument()

    mockGetCurrentDeviceEndpoint.mockResolvedValue('https://push.example/dev-1')
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: { ...DEFAULT_PREFS },
      subscriptions: [
        {
          id: 'sub-1',
          endpoint: 'https://push.example/dev-1',
          device_label: 'Chrome on Android',
          created_at: '2026-12-20T12:00:00Z',
        },
      ],
    })

    await user.click(enableBtn)
    expect(await screen.findByRole('button', { name: 'Turn off on this device' })).toBeInTheDocument()
    expect(screen.getByText('Chrome on Android')).toBeInTheDocument()
    expect(screen.getByText('This device', { selector: '.push-device-tag' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Send test notification' }))
    expect(await screen.findByText(/Test notification sent/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Detailed' }))
    await waitFor(() => {
      expect(mockSaveNotificationPreferences).toHaveBeenCalledWith(
        expect.anything(),
        'u1',
        expect.objectContaining({ content_privacy: 'detailed' })
      )
    })
    expect(screen.getByText(/Marta added Lidl/i)).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: 'Quiet hours' }))
    expect(await screen.findByLabelText('Quiet hours start')).toBeInTheDocument()
    expect(screen.getByLabelText('Quiet hours end')).toBeInTheDocument()
  })

  it('disables controls when offline', async () => {
    mockUseOnlineStatus.mockReturnValue({ isOnline: false })
    renderSection()
    expect(await screen.findByRole('button', { name: 'Enable notifications' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'New bills' })).toBeDisabled()
  })
})
