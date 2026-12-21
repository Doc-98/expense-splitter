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
    expect(screen.getByText('(this device)', { selector: '.push-device-tag' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Send test notification' }))
    expect(await screen.findByText(/Test notification sent/i)).toBeInTheDocument()

    const detailedBtn = screen.getByRole('button', { name: 'Detailed' })
    const privateBtn = screen.getByRole('button', { name: 'Private' })
    expect(privateBtn).toHaveClass('tab', 'active')
    expect(detailedBtn).toHaveClass('tab')
    expect(detailedBtn).not.toHaveClass('active')

    await user.click(detailedBtn)
    await waitFor(() => {
      expect(mockSaveNotificationPreferences).toHaveBeenCalledWith(
        expect.anything(),
        'u1',
        expect.objectContaining({ content_privacy: 'detailed' })
      )
    })
    expect(detailedBtn).toHaveClass('tab', 'active')
    expect(screen.getByText('Marta added Lidl (€42.50) — your share €14.17')).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: 'Quiet hours' }))
    expect(await screen.findByLabelText('Quiet hours start')).toBeInTheDocument()
    expect(screen.getByLabelText('Quiet hours end')).toBeInTheDocument()
  })

  it('keeps preference controls disabled after a failed load so defaults can never overwrite saved settings', async () => {
    mockFetchNotificationSettings.mockRejectedValue(new Error('Network down'))
    renderSection()

    expect(await screen.findByRole('alert')).toHaveTextContent(/Network down/i)
    expect(screen.getByRole('checkbox', { name: 'New bills' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Detailed' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(mockSaveNotificationPreferences).not.toHaveBeenCalled()
  })

  it('saves quiet hours on blur and ignores empty values', async () => {
    const user = userEvent.setup()
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: { ...DEFAULT_PREFS, quiet_hours_enabled: true },
      subscriptions: [],
    })
    renderSection()

    const startInput = await screen.findByLabelText('Quiet hours start')
    await user.clear(startInput)
    await user.tab()
    expect(mockSaveNotificationPreferences).not.toHaveBeenCalled()
    expect(startInput).toHaveValue('22:00')

    await user.clear(startInput)
    await user.type(startInput, '23:15')
    expect(mockSaveNotificationPreferences).not.toHaveBeenCalled()
    await user.tab()
    await waitFor(() => {
      expect(mockSaveNotificationPreferences).toHaveBeenCalledWith(
        expect.anything(),
        'u1',
        expect.objectContaining({ quiet_hours_start: '23:15' })
      )
    })
  })

  it('reports sent: 0 honestly when no active device receives a test notification', async () => {
    const user = userEvent.setup()
    mockGetCurrentDeviceEndpoint.mockResolvedValue('https://push.example/dev-1')
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: { ...DEFAULT_PREFS },
      subscriptions: [{ id: 'sub-1', endpoint: 'https://push.example/dev-1', device_label: 'Chrome' }],
    })
    mockSendTestPush.mockResolvedValue({ ok: true, sent: 0, claimed: 1 })
    renderSection()

    await user.click(await screen.findByRole('button', { name: 'Send test notification' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/No active device received/i)
  })

  it('shows offline message, disables controls, and avoids misleading Enable button when opened offline', async () => {
    mockUseOnlineStatus.mockReturnValue({ isOnline: false })
    renderSection()
    expect(await screen.findByText(/reconnect to make changes/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Enable notifications' })).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'New bills' })).toBeDisabled()
  })
})
