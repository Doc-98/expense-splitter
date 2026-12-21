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
      expect(sanitizeNotificationUrl('')).toBe('/')
      expect(sanitizeNotificationUrl(null)).toBe('/')
      expect(sanitizeNotificationUrl(undefined)).toBe('/')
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
    })
  })

  describe('registerPushHandlers', () => {
    it('registers push and notificationclick listeners', () => {
      const addEventListener = vi.fn()
      registerPushHandlers({ addEventListener })
      expect(addEventListener).toHaveBeenCalledWith('push', expect.any(Function))
      expect(addEventListener).toHaveBeenCalledWith('notificationclick', expect.any(Function))
    })
  })
})
