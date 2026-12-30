import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { CurrencyProvider } from '../context/CurrencyProvider'
import SettingsNotificationsSection from './SettingsNotificationsSection'
import { BellIcon } from './icons'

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

const deviceSwitch = () => screen.findByRole('checkbox', { name: 'Notifications on this device' })
const optionsAreOut = () => screen.getByText('Tell me about').closest('[inert]') === null

function renderSection() {
  return render(
    <MemoryRouter>
      <CurrencyProvider>
        <SettingsNotificationsSection />
      </CurrencyProvider>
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

  it('shows unsupported notice when Web Push is not supported', async () => {
    mockGetPushEnvironment.mockReturnValue({
      configured: true,
      supported: false,
      isIosNonStandalone: false,
      permission: 'unsupported',
    })
    renderSection()
    expect(await screen.findByText(/doesn’t support Web Push/i)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Notifications on this device' })).not.toBeInTheDocument()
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
    const device = await deviceSwitch()
    expect(device).not.toBeChecked()
    expect(optionsAreOut()).toBe(false)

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

    await user.click(device)
    await waitFor(async () => expect(await deviceSwitch()).toBeChecked())
    expect(optionsAreOut()).toBe(true)
    expect(screen.getByText('New bill added')).toBeInTheDocument()
    expect(screen.getByText('Chrome on Android').closest('li')).toHaveTextContent('This device')

    await user.click(screen.getByRole('button', { name: 'Send a test notification' }))
    expect(await screen.findByText(/Test notification sent/i)).toBeInTheDocument()

    const detailedBtn = screen.getByRole('button', { name: 'Detailed' })
    const privateBtn = screen.getByRole('button', { name: 'Private' })
    expect(privateBtn).toHaveAttribute('aria-pressed', 'true')
    expect(detailedBtn).toHaveAttribute('aria-pressed', 'false')

    await user.click(detailedBtn)
    await waitFor(() => {
      expect(mockSaveNotificationPreferences).toHaveBeenCalledWith(
        expect.anything(),
        'u1',
        expect.objectContaining({ content_privacy: 'detailed' })
      )
    })
    expect(detailedBtn).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Marta added Lidl (€42.50), your share €14.17')).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: /^Quiet hours/ }))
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

  it('does not overwrite an in-progress edit to the other quiet-hours input when an earlier save settles or fails', async () => {
    const user = userEvent.setup()
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: { ...DEFAULT_PREFS, quiet_hours_enabled: true },
      subscriptions: [],
    })

    let resolveFirst
    let rejectSecond
    mockSaveNotificationPreferences.mockImplementationOnce(
      (_sb, _uid, next) =>
        new Promise((resolve) => {
          resolveFirst = () => resolve(next)
        })
    )

    renderSection()

    const startInput = await screen.findByLabelText('Quiet hours start')
    const endInput = screen.getByLabelText('Quiet hours end')

    // Blur "From" to start an in-flight save, then edit "Until" before it settles.
    await user.clear(startInput)
    await user.type(startInput, '23:00')
    await user.tab()
    expect(mockSaveNotificationPreferences).toHaveBeenCalledTimes(1)

    await user.clear(endInput)
    await user.type(endInput, '07:30')
    expect(endInput).toHaveValue('07:30')

    // First save resolves with stale quiet_hours_end ('08:00') -> must NOT clobber '07:30'.
    resolveFirst()
    await waitFor(() => expect(startInput).toHaveValue('23:00'))
    expect(endInput).toHaveValue('07:30')

    // Blur "Until" (saves '07:30' via default mock), then start a failing save on "From"
    // and edit "Until" again while that failing save is in flight -> rollback must NOT clobber "Until".
    mockSaveNotificationPreferences
      .mockImplementationOnce((_sb, _uid, next) => Promise.resolve(next))
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectSecond = () => reject(new Error('Save failed'))
          })
      )

    await user.clear(startInput)
    await user.type(startInput, '23:45')
    await user.tab()
    expect(mockSaveNotificationPreferences).toHaveBeenCalledTimes(3)

    await user.clear(endInput)
    await user.type(endInput, '06:45')
    expect(endInput).toHaveValue('06:45')

    rejectSecond()
    expect(await screen.findByRole('alert')).toHaveTextContent(/Save failed/i)
    expect(startInput).toHaveValue('23:00')
    expect(endInput).toHaveValue('06:45')
  })

  it('ends up as the database has it when saves overlap and one fails', async () => {
    mockFetchNotificationSettings.mockResolvedValue({ preferences: DEFAULT_PREFS, subscriptions: [] })
    const saves = []
    mockSaveNotificationPreferences.mockImplementation(
      (_sb, _uid, next) => new Promise((resolve, reject) => saves.push({ resolve: () => resolve(next), reject }))
    )
    renderSection()
    const bills = await screen.findByRole('checkbox', { name: /bill/i, hidden: true })
    const payments = screen.getByRole('checkbox', { name: /payment/i, hidden: true })
    await waitFor(() => expect(bills).toBeEnabled())
    fireEvent.click(bills)
    fireEvent.click(payments)
    await waitFor(() => expect(saves).toHaveLength(2))

    // The second had the first one's change in it too, so it's there after all.
    saves[0].reject(new Error('Save failed'))
    await waitFor(() => expect(bills).toBeChecked())
    saves[1].resolve()
    await waitFor(() => expect(bills).not.toBeChecked())
    expect(payments).not.toBeChecked()

    // Both fail: back to that, not to what the one before was after.
    fireEvent.click(bills)
    fireEvent.click(payments)
    await waitFor(() => expect(saves).toHaveLength(4))
    saves[2].reject(new Error('Save failed'))
    saves[3].reject(new Error('Save failed'))
    await waitFor(() => expect(bills).not.toBeChecked())
    expect(payments).not.toBeChecked()
  })

  it('moves quiet hours an hour at a time, past midnight too, and saves once after a run of taps', async () => {
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: { ...DEFAULT_PREFS, quiet_hours_enabled: true },
      subscriptions: [],
    })
    const { unmount } = renderSection()
    const start = await screen.findByLabelText('Quiet hours start')
    const later = screen.getByLabelText('Quiet hours start, an hour later')
    await waitFor(() => expect(later).toBeEnabled())
    for (const time of ['23:00', '00:00', '01:00']) {
      fireEvent.click(later)
      expect(start).toHaveValue(time)
    }
    expect(mockSaveNotificationPreferences).not.toHaveBeenCalled()
    await waitFor(() => expect(mockSaveNotificationPreferences).toHaveBeenCalledOnce())
    expect(mockSaveNotificationPreferences.mock.calls[0][2]).toMatchObject({ quiet_hours_start: '01:00' })

    // Left before it was saved: saved on the way out.
    await waitFor(() => expect(later).toBeEnabled())
    fireEvent.click(screen.getByLabelText('Quiet hours end, an hour earlier'))
    unmount()
    expect(mockSaveNotificationPreferences).toHaveBeenCalledTimes(2)
    expect(mockSaveNotificationPreferences.mock.calls[1][2]).toMatchObject({ quiet_hours_end: '07:00' })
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

    await user.click(await screen.findByRole('button', { name: 'Send a test notification' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/No active device received/i)
  })

  it('shows error when enabling fails', async () => {
    const user = userEvent.setup()
    mockSubscribeCurrentDevice.mockRejectedValue(new Error('Push service unreachable'))
    renderSection()
    await user.click(await deviceSwitch())
    expect(await screen.findByRole('alert')).toHaveTextContent(/Push service unreachable/i)
    expect(await deviceSwitch()).not.toBeChecked()
  })

  it('marks only the current device, removes another device, and turns off this device', async () => {
    const user = userEvent.setup()
    mockGetCurrentDeviceEndpoint.mockResolvedValue('https://push.example/here')
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: { ...DEFAULT_PREFS },
      subscriptions: [
        { id: 'sub-1', endpoint: 'https://push.example/here', device_label: 'Work laptop' },
        { id: 'sub-2', endpoint: 'https://push.example/other', device_label: 'Old tablet' },
      ],
    })
    mockRemovePushSubscription.mockResolvedValue(undefined)
    mockUnsubscribeCurrentDevice.mockResolvedValue(true)

    renderSection()
    await screen.findByText('Old tablet')
    expect(screen.getByText('Work laptop').closest('li')).toHaveTextContent('This device')
    expect(screen.getByText('Old tablet').closest('li')).not.toHaveTextContent('This device')

    await user.click(screen.getByRole('button', { name: 'Remove Old tablet' }))
    await waitFor(() => expect(mockRemovePushSubscription).toHaveBeenCalledWith(expect.anything(), 'sub-2', expect.any(Object)))

    await user.click(await deviceSwitch())
    await waitFor(() => expect(mockUnsubscribeCurrentDevice).toHaveBeenCalledTimes(1))
  })

  it.each([
    ['New bills', 'bills_enabled'],
    ['Recorded payments', 'payments_enabled'],
    ['Scheduled subscriptions', 'subscriptions_enabled'],
    ['Budget alerts', 'budget_alerts_enabled'],
  ])('toggles "%s" and saves %s', async (label, key) => {
    const user = userEvent.setup()
    renderSection()
    const el = await screen.findByRole('checkbox', { name: label })
    await waitFor(() => expect(el).toBeChecked())
    await user.click(el)
    await waitFor(() => {
      expect(mockSaveNotificationPreferences).toHaveBeenCalledWith(
        expect.anything(),
        'u1',
        expect.objectContaining({ [key]: false })
      )
    })
  })

  it('hides quiet-hours pickers until enabled, normalizes HH:MM:SS values, and links to Profile time zone', async () => {
    mockFetchNotificationSettings.mockResolvedValue({
      preferences: { ...DEFAULT_PREFS, quiet_hours_enabled: false },
      subscriptions: [],
    })
    const { unmount } = renderSection()
    await deviceSwitch()
    expect(screen.getByLabelText('Quiet hours start').closest('.set-fold')).toHaveAttribute('inert')
    unmount()

    mockFetchNotificationSettings.mockResolvedValue({
      preferences: {
        ...DEFAULT_PREFS,
        quiet_hours_enabled: true,
        quiet_hours_start: '22:00:00',
        quiet_hours_end: '08:00:00',
      },
      subscriptions: [],
    })
    renderSection()
    const startInput = await screen.findByLabelText('Quiet hours start')
    expect(startInput).toHaveValue('22:00')
    expect(screen.getByLabelText('Quiet hours end')).toHaveValue('08:00')
    expect(screen.getByRole('link', { name: /Profile/i })).toHaveAttribute('href', '/settings?section=profile')
  })

  it('shows offline message, disables controls, and avoids misleading Enable button when opened offline', async () => {
    mockUseOnlineStatus.mockReturnValue({ isOnline: false })
    renderSection()
    expect(await screen.findByText(/reconnect to make changes/i)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Notifications on this device' })).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'New bills' })).toBeDisabled()
  })

  it('BellIcon is a decorative 24x24 currentColor stroke icon', () => {
    const { container } = render(<BellIcon />)
    const svg = container.querySelector('svg')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24')
    expect(container.innerHTML).toContain('currentColor')
    expect(container.innerHTML).toContain('stroke-width="2"')
  })
})
