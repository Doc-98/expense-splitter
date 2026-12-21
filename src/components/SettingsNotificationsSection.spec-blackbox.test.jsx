import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import SettingsNotificationsSection from './SettingsNotificationsSection'
import { BellIcon } from './icons'

const m = vi.hoisted(() => ({
  env: vi.fn(),
  endpoint: vi.fn(),
  fetch: vi.fn(),
  save: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  remove: vi.fn(),
  test: vi.fn(),
}))

vi.mock('../lib/pushNotifications', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    getPushEnvironment: m.env,
    isPushConfigured: () => m.env().configured,
    getCurrentDeviceEndpoint: m.endpoint,
    fetchNotificationSettings: m.fetch,
    saveNotificationPreferences: m.save,
    subscribeCurrentDevice: m.subscribe,
    unsubscribeCurrentDevice: m.unsubscribe,
    removePushSubscription: m.remove,
    sendTestPush: m.test,
  }
})
vi.mock('../supabaseClient', () => {
  const chain = new Proxy(
    {},
    { get: (_t, p) => (p === 'then' ? (res) => Promise.resolve({ data: null, error: null }).then(res) : () => chain) },
  )
  return { supabase: { from: () => chain, rpc: () => chain } }
})
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))

const HERE = 'https://push.example/here'
const SUBS = [
  { id: 'sub-1', endpoint: HERE, device_label: 'Work laptop' },
  { id: 'sub-2', endpoint: 'https://push.example/other', device_label: 'Old tablet' },
]
const env = (over) => ({
  configured: true,
  supported: true,
  isIosNonStandalone: false,
  permission: 'default',
  ...over,
})

function setup({ environment = env(), endpoint = null, subscriptions = [], preferences = {} } = {}) {
  m.env.mockReturnValue(environment)
  m.endpoint.mockResolvedValue(endpoint)
  m.fetch.mockResolvedValue({
    preferences: {
      bills_enabled: true,
      payments_enabled: true,
      subscriptions_enabled: true,
      budget_alerts_enabled: true,
      content_privacy: 'private',
      quiet_hours_enabled: false,
      quiet_hours_start: '22:00:00',
      quiet_hours_end: '08:00:00',
      ...preferences,
    },
    subscriptions,
  })
  return render(
    <MemoryRouter>
      <SettingsNotificationsSection />
    </MemoryRouter>,
  )
}
const subscribed = { environment: env({ permission: 'granted' }), endpoint: HERE, subscriptions: SUBS }
const toggle = (name) => screen.queryByRole('switch', { name }) ?? screen.queryByRole('checkbox', { name })
const findToggleEl = async (name) => {
  await waitFor(() => expect(toggle(name)).not.toBeNull())
  return toggle(name)
}
const enable = () => screen.queryByRole('button', { name: 'Enable notifications' })
const text = () => document.body.textContent

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset())
  m.save.mockImplementation((_s, _u, patch) => Promise.resolve(patch))
  m.subscribe.mockResolvedValue({ id: 'sub-1', endpoint: HERE, deviceLabel: 'Work laptop' })
  m.unsubscribe.mockResolvedValue(true)
  m.remove.mockResolvedValue()
  m.test.mockResolvedValue({ ok: true, sent: 1 })
})
afterEach(() => vi.restoreAllMocks())

describe('states that cannot enable', () => {
  it.each([
    ['unconfigured', { configured: false }, /configured/i],
    ['iOS tab', { isIosNonStandalone: true, supported: false }, /Add to Home Screen/i],
    ['unsupported', { supported: false }, /support/i],
    ['denied', { permission: 'denied' }, /blocked/i],
  ])('%s: explains and offers no working Enable button', async (_n, over, message) => {
    setup({ environment: env(over) })
    await waitFor(() => expect(text()).toMatch(message))
    const button = enable()
    if (button) expect(button).toBeDisabled()
    expect(m.subscribe).not.toHaveBeenCalled()
  })
})

describe('supported and configured', () => {
  it('enables this device from a click only', async () => {
    const user = userEvent.setup()
    setup()
    const button = await screen.findByRole('button', { name: 'Enable notifications' })
    expect(m.subscribe).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Send test notification' })).not.toBeInTheDocument()
    await user.click(button)
    expect(m.subscribe).toHaveBeenCalledTimes(1)
  })
  it('tells the user when enabling fails', async () => {
    const user = userEvent.setup()
    m.subscribe.mockRejectedValue(new Error('Push service unreachable'))
    setup()
    await user.click(await screen.findByRole('button', { name: 'Enable notifications' }))
    await waitFor(() => expect(text()).toMatch(/unreachable|couldn.t|could not|failed|try again/i))
  })
  it('when subscribed: turn off, send test, and the device list', async () => {
    const user = userEvent.setup()
    setup(subscribed)
    await user.click(await screen.findByRole('button', { name: 'Send test notification' }))
    expect(m.test).toHaveBeenCalledTimes(1)
    expect(text()).toContain('Work laptop')
    expect(text()).toContain('Old tablet')
    expect(screen.getAllByRole('button', { name: /^Remove/ })).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Turn off on this device' }))
    expect(m.unsubscribe).toHaveBeenCalledTimes(1)
  })
  it('marks only the current device "(this device)"', async () => {
    setup(subscribed)
    await screen.findByText(/Old tablet/)
    await waitFor(() => expect(text()).toContain('Work laptop'))
    expect(text().match(/\(this device\)/g) ?? []).toHaveLength(1)
  })
  it('removes another device', async () => {
    const user = userEvent.setup()
    setup(subscribed)
    await screen.findByText(/Old tablet/)
    await user.click(screen.getAllByRole('button', { name: /^Remove/ })[1])
    const dialog = screen.queryByRole('dialog') ?? screen.queryByRole('alertdialog')
    if (dialog) await user.click(within(dialog).getByRole('button', { name: /remove/i }))
    await waitFor(() => expect(m.remove).toHaveBeenCalled())
    expect(m.remove.mock.calls[0][1]).toBe('sub-2')
  })
  it.each([
    ['New bills', 'bills_enabled'],
    ['Recorded payments', 'payments_enabled'],
    ['Scheduled subscriptions', 'subscriptions_enabled'],
    ['Budget alerts', 'budget_alerts_enabled'],
  ])('switch "%s" saves %s', async (name, key) => {
    const user = userEvent.setup()
    setup(subscribed)
    const el = await findToggleEl(new RegExp(name))
    await waitFor(() => expect(el).toBeChecked())
    await user.click(el)
    expect(m.save).toHaveBeenCalledWith(expect.anything(), 'user-me', expect.objectContaining({ [key]: false }))
  })
  it('shows lock-screen privacy defaulting to Private and can switch to Detailed', async () => {
    const user = userEvent.setup()
    setup(subscribed)
    await waitFor(() => expect(text()).toContain('Lock-screen privacy'))
    expect(text()).toContain('Private')
    const control =
      screen.queryByRole('radio', { name: /Detailed/ }) ??
      screen.queryByRole('button', { name: /Detailed/ }) ??
      toggle(/Detailed|Lock-screen privacy/)
    expect(control).not.toBeNull()
    await user.click(control)
    expect(m.save).toHaveBeenCalledWith(
      expect.anything(),
      'user-me',
      expect.objectContaining({ content_privacy: 'detailed' }),
    )
  })
  it('hides quiet hour pickers until enabled', async () => {
    setup(subscribed)
    await findToggleEl(/Quiet hours/)
    expect(document.querySelectorAll('input[type="time"]')).toHaveLength(0)
  })
  it('shows HH:MM pickers and a Profile time zone note when enabled', async () => {
    setup({ ...subscribed, preferences: { quiet_hours_enabled: true } })
    await waitFor(() => expect(document.querySelectorAll('input[type="time"]')).toHaveLength(2))
    const [start, end] = document.querySelectorAll('input[type="time"]')
    expect(start.value).toMatch(/^22:00/)
    expect(end.value).toMatch(/^08:00/)
    expect(screen.getByRole('link', { name: /profile|time zone/i }).getAttribute('href')).toContain('section=profile')
  })
  it('disables every change offline and says why', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    setup(subscribed)
    await findToggleEl(/Quiet hours/)
    for (const name of [/New bills/, /Recorded payments/, /Scheduled subscriptions/, /Budget alerts/, /Quiet hours/]) {
      expect(toggle(name), String(name)).toBeDisabled()
    }
    for (const b of screen.queryAllByRole('button', { name: /^Remove/ })) expect(b).toBeDisabled()
    const send = screen.queryByRole('button', { name: 'Send test notification' })
    if (send) expect(send).toBeDisabled()
    expect(document.body.innerHTML).toMatch(/reconnect to make changes/)
  })
})

describe('BellIcon', () => {
  it('is a decorative 24x24 currentColor stroke icon', () => {
    const { container } = render(<BellIcon />)
    const svg = container.querySelector('svg')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24')
    expect(container.innerHTML).toContain('currentColor')
    expect(container.innerHTML).toContain('stroke-width="2"')
  })
})
