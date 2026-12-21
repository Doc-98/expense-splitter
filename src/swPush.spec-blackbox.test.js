import { describe, expect, it, vi } from 'vitest'
import {
  handleNotificationClick,
  handlePushEvent,
  parsePushPayload,
  registerPushHandlers,
  sanitizeNotificationUrl,
} from './swPush'

const ORIGIN = 'https://spesa.test'
const data = (raw) => ({ json: () => JSON.parse(raw), text: () => raw })

function sw(clientList = []) {
  return {
    location: { origin: ORIGIN },
    registration: { showNotification: vi.fn(() => Promise.resolve()) },
    clients: {
      matchAll: vi.fn(() => Promise.resolve(clientList)),
      openWindow: vi.fn(() => Promise.resolve()),
    },
    addEventListener: vi.fn(),
  }
}
function windowClient(url) {
  const c = { url, type: 'window', postMessage: vi.fn() }
  c.focus = vi.fn(() => Promise.resolve(c))
  return c
}
const click = (url) => ({ notification: { data: { url }, close: vi.fn() }, waitUntil: vi.fn() })

describe('sanitizeNotificationUrl', () => {
  it.each(['/', '/groups/x', '/settings?section=notifications'])('keeps %s', (url) => {
    expect(sanitizeNotificationUrl(url)).toBe(url)
  })
  it.each([
    'https://evil.example',
    '//evil.example',
    'javascript:alert(1)',
    'data:text/html,x',
    'groups/x',
    '',
    null,
    undefined,
  ])('rejects %s', (url) => {
    expect(sanitizeNotificationUrl(url)).toBe('/')
  })
  // Browsers resolve both of these to https://evil.example/.
  it.each(['/\\evil.example', '/\t/evil.example'])('rejects the disguised external URL %j', (url) => {
    expect(new URL(sanitizeNotificationUrl(url), ORIGIN).origin).toBe(ORIGIN)
  })
})

describe('parsePushPayload', () => {
  it('parses JSON', () => {
    const payload = { title: 'Trip', body: 'New bill added', url: '/groups/x', tag: 't1', icon: '/icon-192.png' }
    expect(parsePushPayload(data(JSON.stringify(payload)))).toMatchObject(payload)
  })
  it.each([
    ['plain text', data('hello there')],
    ['invalid JSON', data('{"title": ')],
    ['empty string', data('')],
    ['null', null],
    ['undefined', undefined],
    ['JSON null', data('null')],
  ])('falls back cleanly for %s', (_name, input) => {
    const out = parsePushPayload(input)
    expect(typeof out.title).toBe('string')
    expect(out.title.length).toBeGreaterThan(0)
    expect(typeof out.body).toBe('string')
  })
})

describe('handlePushEvent', () => {
  it('shows the notification with the app icon, tag and url', async () => {
    const self = sw()
    await handlePushEvent(self, {
      data: data(JSON.stringify({ title: 'Trip', body: 'New bill added', url: '/groups/x', tag: 't1' })),
      waitUntil: vi.fn(),
    })
    expect(self.registration.showNotification).toHaveBeenCalledWith(
      'Trip',
      expect.objectContaining({ body: 'New bill added', icon: '/icon-192.png', tag: 't1', data: { url: '/groups/x' } }),
    )
  })
  it('sanitizes an external url', async () => {
    const self = sw()
    await handlePushEvent(self, {
      data: data(JSON.stringify({ title: 'Trip', body: 'b', url: 'https://evil.example' })),
      waitUntil: vi.fn(),
    })
    expect(self.registration.showNotification.mock.calls[0][1].data).toEqual({ url: '/' })
  })
  it('still shows something for an empty push', async () => {
    const self = sw()
    await handlePushEvent(self, { data: null, waitUntil: vi.fn() })
    expect(self.registration.showNotification).toHaveBeenCalledTimes(1)
  })
})

describe('handleNotificationClick', () => {
  it('focuses an open window and posts PUSH_NAVIGATE', async () => {
    const client = windowClient(`${ORIGIN}/`)
    const self = sw([client])
    const e = click('/groups/x')
    await handleNotificationClick(self, e)
    expect(e.notification.close).toHaveBeenCalled()
    expect(client.focus).toHaveBeenCalled()
    expect(client.postMessage).toHaveBeenCalledWith({ type: 'PUSH_NAVIGATE', url: '/groups/x' })
    expect(self.clients.openWindow).not.toHaveBeenCalled()
  })
  it('opens a window when none is open', async () => {
    const self = sw([])
    await handleNotificationClick(self, click('/groups/x'))
    expect(self.clients.openWindow).toHaveBeenCalledWith('/groups/x')
  })
  it('ignores windows of another origin', async () => {
    const other = windowClient('https://elsewhere.example/')
    const self = sw([other])
    await handleNotificationClick(self, click('/groups/x'))
    expect(other.postMessage).not.toHaveBeenCalled()
    expect(self.clients.openWindow).toHaveBeenCalledWith('/groups/x')
  })
  it('falls back to / for an external url', async () => {
    const self = sw([])
    await handleNotificationClick(self, click('https://evil.example'))
    expect(self.clients.openWindow).toHaveBeenCalledWith('/')
  })
  it('copes with a notification without data', async () => {
    const self = sw([])
    await handleNotificationClick(self, { notification: { close: vi.fn() }, waitUntil: vi.fn() })
    expect(self.clients.openWindow).toHaveBeenCalledWith('/')
  })
})

describe('registerPushHandlers', () => {
  const register = (self) => {
    registerPushHandlers(self)
    return Object.fromEntries(self.addEventListener.mock.calls)
  }
  it('registers push and notificationclick, each keeping the worker alive with waitUntil', async () => {
    const self = sw([])
    const on = register(self)
    expect(on.push).toBeTypeOf('function')
    expect(on.notificationclick).toBeTypeOf('function')

    const push = { data: data(JSON.stringify({ title: 'Trip', body: 'b', url: '/' })), waitUntil: vi.fn() }
    on.push(push)
    expect(push.waitUntil).toHaveBeenCalledTimes(1)
    await push.waitUntil.mock.calls[0][0]
    expect(self.registration.showNotification).toHaveBeenCalled()

    const tap = click('/groups/x')
    on.notificationclick(tap)
    expect(tap.waitUntil).toHaveBeenCalledTimes(1)
    await tap.waitUntil.mock.calls[0][0]
    expect(self.clients.openWindow).toHaveBeenCalledWith('/groups/x')
  })
})
