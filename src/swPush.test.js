import { describe, it, expect, vi } from 'vitest'
import {
  sanitizeNotificationUrl,
  parsePushPayload,
  handlePushEvent,
  handleNotificationClick,
  registerPushHandlers,
} from './swPush'

describe('swPush', () => {
  describe('sanitizeNotificationUrl', () => {
    it('allows same-origin relative paths', () => {
      expect(sanitizeNotificationUrl('/groups/g1/bills/b1')).toBe('/groups/g1/bills/b1')
      expect(sanitizeNotificationUrl('/settings?section=notifications')).toBe('/settings?section=notifications')
      expect(sanitizeNotificationUrl('/')).toBe('/')
    })

    it('rejects external, protocol-relative, backslash, control-char, and non-string URLs', () => {
      expect(sanitizeNotificationUrl('https://evil.example/phish')).toBe('/')
      expect(sanitizeNotificationUrl('//evil.example/phish')).toBe('/')
      expect(sanitizeNotificationUrl('/\\evil.example')).toBe('/')
      expect(sanitizeNotificationUrl('/\t/evil.example')).toBe('/')
      expect(sanitizeNotificationUrl('/\n/evil.example')).toBe('/')
      expect(sanitizeNotificationUrl('javascript:alert(1)')).toBe('/')
      expect(sanitizeNotificationUrl('data:text/html,x')).toBe('/')
      expect(sanitizeNotificationUrl('groups/x')).toBe('/')
      expect(sanitizeNotificationUrl('')).toBe('/')
      expect(sanitizeNotificationUrl(null)).toBe('/')
      expect(sanitizeNotificationUrl(undefined)).toBe('/')
      for (const tricky of [
        '/\\evil.example',
        '/\t/evil.example',
        '/..//evil.example',
        '/.//evil.example',
        '/%2e%2e//evil.example',
        '/groups/..//evil.example',
      ]) {
        expect(sanitizeNotificationUrl(tricky)).toBe('/')
        expect(new URL(sanitizeNotificationUrl(tricky), 'https://spesa.test').origin).toBe('https://spesa.test')
      }
    })
  })

  describe('parsePushPayload', () => {
    it('parses JSON push data and sanitizes url and icon', () => {
      const payload = parsePushPayload({
        json: () => ({
          title: 'Household',
          body: 'New bill added',
          url: '/groups/123/bills/456',
          tag: 'bill-456',
          icon: 'https://evil.example/i.png',
        }),
      })
      expect(payload).toEqual({
        title: 'Household',
        body: 'New bill added',
        url: '/groups/123/bills/456',
        tag: 'bill-456',
        icon: '/icon-192.png',
      })
    })

    it('falls back gracefully on invalid JSON or missing data', () => {
      expect(
        parsePushPayload({
          json: () => {
            throw new SyntaxError('bad json')
          },
          text: () => 'Plain alert',
        })
      ).toMatchObject({ title: 'Spesa', body: 'Plain alert', url: '/' })

      expect(parsePushPayload(null)).toMatchObject({
        title: 'Spesa',
        body: 'New activity in Spesa',
        url: '/',
      })
      for (const edge of [undefined, '', 'null', { json: () => null, text: () => 'null' }]) {
        const out = parsePushPayload(edge)
        expect(out.title.length).toBeGreaterThan(0)
        expect(out.body.length).toBeGreaterThan(0)
        expect(out.url).toBe('/')
      }
    })
  })

  describe('handlePushEvent', () => {
    it('displays a notification via registration.showNotification inside waitUntil', async () => {
      const showNotification = vi.fn().mockResolvedValue(undefined)
      const waitUntil = vi.fn()
      const swSelf = { registration: { showNotification } }

      await handlePushEvent(swSelf, {
        data: { json: () => ({ title: 'Trip', body: 'New bill added', url: '/groups/g1', tag: 'bill-1' }) },
        waitUntil,
      })

      expect(waitUntil).toHaveBeenCalledTimes(1)
      expect(showNotification).toHaveBeenCalledWith('Trip', {
        body: 'New bill added',
        icon: '/icon-192.png',
        tag: 'bill-1',
        data: { url: '/groups/g1' },
      })
    })

    it('sanitizes external URLs and still shows a notification for empty push data', async () => {
      const showNotification = vi.fn().mockResolvedValue(undefined)
      const swSelf = { registration: { showNotification } }

      await handlePushEvent(swSelf, {
        data: { json: () => ({ title: 'Trip', body: 'b', url: 'https://evil.example' }) },
        waitUntil: vi.fn(),
      })
      expect(showNotification.mock.calls[0][1].data).toEqual({ url: '/' })

      await handlePushEvent(swSelf, { data: null, waitUntil: vi.fn() })
      expect(showNotification).toHaveBeenCalledTimes(2)
    })
  })

  describe('handleNotificationClick', () => {
    it('focuses an existing same-origin client and posts PUSH_NAVIGATE', async () => {
      const close = vi.fn()
      const focus = vi.fn().mockResolvedValue(undefined)
      const postMessage = vi.fn()
      const openWindow = vi.fn()
      const swSelf = {
        location: { origin: 'https://spesa.app' },
        clients: {
          matchAll: vi.fn().mockResolvedValue([
            { url: 'https://other.example/', focus: vi.fn(), postMessage: vi.fn() },
            { url: 'https://spesa.app/groups/g1', focus, postMessage },
          ]),
          openWindow,
        },
      }

      await handleNotificationClick(swSelf, {
        notification: { close, data: { url: '/groups/g1/bills/b2' } },
        waitUntil: vi.fn(),
      })

      expect(close).toHaveBeenCalledTimes(1)
      expect(postMessage).toHaveBeenCalledWith({ type: 'PUSH_NAVIGATE', url: '/groups/g1/bills/b2' })
      expect(focus).toHaveBeenCalledTimes(1)
      expect(openWindow).not.toHaveBeenCalled()
    })

    it('opens a new window with sanitized URL when no same-origin client is open', async () => {
      const openWindow = vi.fn().mockResolvedValue({})
      const swSelf = {
        location: { origin: 'https://spesa.app' },
        clients: {
          matchAll: vi.fn().mockResolvedValue([]),
          openWindow,
        },
      }

      await handleNotificationClick(swSelf, {
        notification: { close: vi.fn(), data: { url: 'https://evil.example' } },
        waitUntil: vi.fn(),
      })

      expect(openWindow).toHaveBeenCalledWith('/')

      await handleNotificationClick(swSelf, {
        notification: { close: vi.fn() },
        waitUntil: vi.fn(),
      })
      expect(openWindow).toHaveBeenLastCalledWith('/')
    })
  })

  describe('registerPushHandlers', () => {
    it('registers push and notificationclick listeners that keep the worker alive via waitUntil', async () => {
      const listeners = {}
      const showNotification = vi.fn().mockResolvedValue(undefined)
      const openWindow = vi.fn().mockResolvedValue({})
      const swSelf = {
        location: { origin: 'https://spesa.app' },
        registration: { showNotification },
        clients: { matchAll: vi.fn().mockResolvedValue([]), openWindow },
        addEventListener: vi.fn((type, fn) => {
          listeners[type] = fn
        }),
      }
      registerPushHandlers(swSelf)
      expect(listeners.push).toBeTypeOf('function')
      expect(listeners.notificationclick).toBeTypeOf('function')

      const pushEv = { data: { json: () => ({ title: 'Trip', body: 'b', url: '/' }) }, waitUntil: vi.fn() }
      listeners.push(pushEv)
      expect(pushEv.waitUntil).toHaveBeenCalledTimes(1)
      await pushEv.waitUntil.mock.calls[0][0]
      expect(showNotification).toHaveBeenCalledTimes(1)

      const clickEv = { notification: { close: vi.fn(), data: { url: '/groups/g1' } }, waitUntil: vi.fn() }
      listeners.notificationclick(clickEv)
      expect(clickEv.waitUntil).toHaveBeenCalledTimes(1)
      await clickEv.waitUntil.mock.calls[0][0]
      expect(openWindow).toHaveBeenCalledWith('/groups/g1')
    })
  })
})
