import { describe, it, expect, vi } from 'vitest'
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  detectDeviceLabel,
  getCurrentDeviceEndpoint,
  getPushEnvironment,
  getVapidPublicKey,
  urlBase64ToUint8Array,
  subscribeCurrentDevice,
  unsubscribeCurrentDevice,
  fetchNotificationSettings,
  saveNotificationPreferences,
  removePushSubscription,
  fetchGroupMuted,
  setGroupMuted,
  sendTestPush,
} from './pushNotifications'

describe('pushNotifications', () => {
  it('converts base64url VAPID public keys to Uint8Array and reads VAPID env', () => {
    expect(Array.from(urlBase64ToUint8Array('AQIDBA'))).toEqual([1, 2, 3, 4])
    expect(Array.from(urlBase64ToUint8Array('-_8'))).toEqual([251, 255])
    expect(() => urlBase64ToUint8Array('')).toThrow()
    expect(getVapidPublicKey({ VITE_VAPID_PUBLIC_KEY: '  KEY123  ' })).toBe('KEY123')
    expect(getVapidPublicKey({})).toBe('')
    expect(DEFAULT_NOTIFICATION_PREFERENCES).toMatchObject({
      bills_enabled: true,
      payments_enabled: true,
      subscriptions_enabled: true,
      budget_alerts_enabled: true,
      content_privacy: 'private',
      quiet_hours_enabled: false,
      quiet_hours_start: '22:00',
      quiet_hours_end: '08:00',
    })
  })

  it('detects friendly device labels from user agents', () => {
    expect(
      detectDeviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1')
    ).toBe('Safari on iPhone')
    expect(
      detectDeviceLabel('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/125.0.0.0 Mobile Safari/537.36')
    ).toBe('Chrome on Android')
    expect(
      detectDeviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0')
    ).toBe('Firefox on Windows')
    expect(detectDeviceLabel('')).toBe('Browser')
  })

  it('detects unconfigured, iOS non-standalone, and supported push environments', () => {
    const unconfigured = getPushEnvironment({
      env: { VITE_VAPID_PUBLIC_KEY: '' },
      windowObj: { PushManager: {} },
      navigatorObj: { userAgent: 'Chrome/125', serviceWorker: {} },
      notificationApi: { permission: 'default', requestPermission: vi.fn() },
    })
    expect(unconfigured.configured).toBe(false)

    const iosTab = getPushEnvironment({
      env: { VITE_VAPID_PUBLIC_KEY: 'BEl6...' },
      windowObj: { matchMedia: () => ({ matches: false }) },
      navigatorObj: {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1',
        maxTouchPoints: 5,
        standalone: false,
        serviceWorker: {},
      },
      notificationApi: null,
    })
    expect(iosTab.configured).toBe(true)
    expect(iosTab.isIosNonStandalone).toBe(true)
    expect(iosTab.supported).toBe(false)

    const iosStandalone = getPushEnvironment({
      env: { VITE_VAPID_PUBLIC_KEY: 'BEl6...' },
      windowObj: { PushManager: {}, matchMedia: () => ({ matches: true }) },
      navigatorObj: {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1',
        maxTouchPoints: 5,
        standalone: true,
        serviceWorker: {},
      },
      notificationApi: { permission: 'default', requestPermission: vi.fn() },
    })
    expect(iosStandalone.isIosNonStandalone).toBe(false)
    expect(iosStandalone.supported).toBe(true)

    const bare = getPushEnvironment({ env: {}, windowObj: {}, navigatorObj: {}, notificationApi: null })
    expect(bare).toMatchObject({ configured: false, supported: false, isIosNonStandalone: false })
  })

  it('reads current device endpoint or null without a subscription', async () => {
    const withSub = {
      getRegistration: vi.fn().mockResolvedValue({
        pushManager: { getSubscription: vi.fn().mockResolvedValue({ endpoint: 'https://push.example/e1' }) },
      }),
    }
    const withoutSub = {
      getRegistration: vi.fn().mockResolvedValue({
        pushManager: { getSubscription: vi.fn().mockResolvedValue(null) },
      }),
    }
    await expect(getCurrentDeviceEndpoint(withSub)).resolves.toBe('https://push.example/e1')
    await expect(getCurrentDeviceEndpoint(withoutSub)).resolves.toBeNull()
  })

  it('subscribes current device and calls upsert_push_subscription RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 'sub-uuid-1', error: null })
    const subscribe = vi.fn().mockResolvedValue({
      endpoint: 'https://push.example/abc',
      toJSON: () => ({
        endpoint: 'https://push.example/abc',
        keys: { p256dh: 'p256-key', auth: 'auth-key' },
      }),
    })
    const swContainer = {
      getRegistration: vi.fn().mockResolvedValue({
        pushManager: {
          getSubscription: vi.fn().mockResolvedValue(null),
          subscribe,
        },
      }),
    }
    const notificationApi = {
      permission: 'default',
      requestPermission: vi.fn().mockResolvedValue('granted'),
    }

    const res = await subscribeCurrentDevice({
      supabase: { rpc },
      vapidPublicKey: 'AQIDBA',
      swContainer,
      notificationApi,
      userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/125.0',
      isOnline: true,
    })

    expect(res).toEqual({
      id: 'sub-uuid-1',
      endpoint: 'https://push.example/abc',
      deviceLabel: 'Chrome on Android',
    })
    expect(subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: new Uint8Array([1, 2, 3, 4]),
    })
    expect(rpc).toHaveBeenCalledWith('upsert_push_subscription', {
      p_endpoint: 'https://push.example/abc',
      p_p256dh: 'p256-key',
      p_auth: 'auth-key',
      p_device_label: 'Chrome on Android',
    })
  })

  it('rejects subscribing when offline, unconfigured, or permission is denied without touching PushManager', async () => {
    const requestPermission = vi.fn().mockResolvedValue('granted')
    const subscribe = vi.fn()
    const swContainer = { getRegistration: vi.fn().mockResolvedValue({ pushManager: { subscribe } }) }

    await expect(
      subscribeCurrentDevice({
        supabase: {},
        vapidPublicKey: 'AQID',
        swContainer,
        notificationApi: { permission: 'default', requestPermission },
        isOnline: false,
      })
    ).rejects.toThrow(/offline/i)
    expect(requestPermission).not.toHaveBeenCalled()

    await expect(
      subscribeCurrentDevice({
        supabase: {},
        vapidPublicKey: '',
        swContainer,
        notificationApi: { permission: 'default', requestPermission },
        isOnline: true,
      })
    ).rejects.toThrow(/not configured/i)
    expect(requestPermission).not.toHaveBeenCalled()
    expect(subscribe).not.toHaveBeenCalled()

    await expect(
      subscribeCurrentDevice({
        supabase: {},
        vapidPublicKey: 'AQID',
        swContainer,
        isOnline: true,
        notificationApi: {
          permission: 'default',
          requestPermission: vi.fn().mockResolvedValue('denied'),
        },
      })
    ).rejects.toThrow(/blocked/i)
    expect(subscribe).not.toHaveBeenCalled()
  })

  it('unsubscribes locally even when offline, and deletes server row when online', async () => {
    const unsubscribe = vi.fn().mockResolvedValue(true)
    const swContainer = {
      getRegistration: vi.fn().mockResolvedValue({
        pushManager: {
          getSubscription: vi.fn().mockResolvedValue({
            endpoint: 'https://push.example/dev1',
            unsubscribe,
          }),
        },
      }),
    }

    const eq = vi.fn().mockResolvedValue({ error: null })
    const del = vi.fn(() => ({ eq }))
    const supabase = { from: vi.fn(() => ({ delete: del })) }

    await expect(unsubscribeCurrentDevice({ supabase, swContainer, isOnline: false })).resolves.toBe(true)
    expect(supabase.from).not.toHaveBeenCalled()
    expect(unsubscribe).toHaveBeenCalledTimes(1)

    await expect(unsubscribeCurrentDevice({ supabase, swContainer, isOnline: true })).resolves.toBe(true)
    expect(supabase.from).toHaveBeenCalledWith('push_subscriptions')
    expect(eq).toHaveBeenCalledWith('endpoint', 'https://push.example/dev1')
    expect(unsubscribe).toHaveBeenCalledTimes(2)

    const failingDb = {
      from: vi.fn(() => {
        throw new TypeError('Failed to fetch')
      }),
    }
    await expect(unsubscribeCurrentDevice({ supabase: failingDb, swContainer, isOnline: true })).resolves.toBe(true)
    expect(unsubscribe).toHaveBeenCalledTimes(3)

    const noSubContainer = {
      getRegistration: vi.fn().mockResolvedValue({
        pushManager: { getSubscription: vi.fn().mockResolvedValue(null) },
      }),
    }
    await expect(unsubscribeCurrentDevice({ supabase, swContainer: noSubContainer, isOnline: true })).resolves.toBe(false)
  })

  it('loads default preferences when no row exists and saves upserted preferences', async () => {
    const supabase = {
      from: vi.fn((table) => {
        if (table === 'notification_preferences') {
          return {
            select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }),
            upsert: (payload) => ({
              select: () => ({ single: () => Promise.resolve({ data: payload, error: null }) }),
            }),
          }
        }
        return {
          select: () => ({
            eq: () => ({
              order: () => Promise.resolve({ data: [{ id: 's1', endpoint: 'https://p/1', device_label: 'Safari on iPhone' }], error: null }),
            }),
          }),
        }
      }),
    }

    const loaded = await fetchNotificationSettings(supabase, 'u1')
    expect(loaded.preferences).toEqual(DEFAULT_NOTIFICATION_PREFERENCES)
    expect(loaded.subscriptions).toHaveLength(1)

    const saved = await saveNotificationPreferences(supabase, 'u1', {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      content_privacy: 'detailed',
      quiet_hours_enabled: true,
      quiet_hours_start: '23:00:00',
    })
    expect(saved.content_privacy).toBe('detailed')
    expect(saved.quiet_hours_enabled).toBe(true)
    expect(saved.quiet_hours_start).toBe('23:00')
  })

  it('saves preferences in the order they were asked for, and loads after them', async () => {
    const events = []
    let finish
    const supabase = {
      from: (table) => ({
        upsert: (row) => {
          events.push(`save ${row.content_privacy}`)
          const saved = { select: () => ({ single: () => Promise.resolve({ data: row, error: null }) }) }
          if (events.length > 1) return saved
          return { select: () => ({ single: () => new Promise((resolve) => (finish = () => resolve({ data: row, error: null }))) }) }
        },
        select: () => {
          events.push(`load ${table}`)
          const none = Promise.resolve({ data: null, error: null })
          return { eq: () => ({ maybeSingle: () => none, order: () => none }) }
        },
      }),
    }
    const prefs = (content_privacy) => ({ ...DEFAULT_NOTIFICATION_PREFERENCES, content_privacy })
    const first = saveNotificationPreferences(supabase, 'u1', prefs('detailed'))
    const second = saveNotificationPreferences(supabase, 'u1', prefs('private'))
    const loaded = fetchNotificationSettings(supabase, 'u1')
    await new Promise((resolve) => setTimeout(resolve))
    expect(events).toEqual(['save detailed'])
    finish()
    await Promise.all([first, second, loaded])
    expect(events.slice(0, 2)).toEqual(['save detailed', 'save private'])
    expect(events[2]).toMatch(/^load/)
  })

  it('removes a subscription and unsubscribes browser when removing current device', async () => {
    const unsubscribe = vi.fn().mockResolvedValue(true)
    const swContainer = {
      getRegistration: vi.fn().mockResolvedValue({
        pushManager: {
          getSubscription: vi.fn().mockResolvedValue({ endpoint: 'https://p/cur', unsubscribe }),
        },
      }),
    }
    const eq = vi.fn().mockResolvedValue({ error: null })
    const supabase = { from: vi.fn(() => ({ delete: () => ({ eq }) })) }

    await removePushSubscription(supabase, 'sub-1', {
      currentEndpoint: 'https://p/cur',
      subscriptionEndpoint: 'https://p/cur',
      swContainer,
    })
    expect(eq).toHaveBeenCalledWith('id', 'sub-1')
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('reads and updates per-group mute setting and sends test push', async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    const supabase = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            eq: () => ({ maybeSingle: () => Promise.resolve({ data: { muted: true }, error: null }) }),
          }),
        }),
        upsert,
      })),
      rpc: vi.fn().mockResolvedValue({ data: 'outbox-1', error: null }),
      functions: {
        invoke: vi.fn().mockResolvedValue({ data: { ok: true, sent: 1 }, error: null }),
      },
    }

    await expect(fetchGroupMuted(supabase, 'u1', 'g1')).resolves.toBe(true)
    await expect(setGroupMuted(supabase, 'u1', 'g1', false)).resolves.toBe(false)
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'u1', group_id: 'g1', muted: false }),
      { onConflict: 'user_id,group_id' }
    )

    const testRes = await sendTestPush(supabase)
    expect(testRes).toEqual({ ok: true, sent: 1, claimed: 0, outboxId: 'outbox-1' })
  })

  it('never hangs on a never-resolving container.ready in read/unsubscribe paths and times out in subscribe', async () => {
    const swContainer = {
      getRegistration: vi.fn().mockResolvedValue(undefined),
      ready: new Promise(() => {}),
    }

    await expect(getCurrentDeviceEndpoint(swContainer)).resolves.toBeNull()
    await expect(unsubscribeCurrentDevice({ supabase: {}, swContainer, isOnline: true })).resolves.toBe(false)
    await expect(
      subscribeCurrentDevice({
        supabase: { rpc: vi.fn() },
        vapidPublicKey: 'AQIDBA',
        swContainer,
        notificationApi: { permission: 'granted', requestPermission: vi.fn() },
        isOnline: true,
        readyTimeoutMs: 25,
      })
    ).rejects.toThrow(/Service worker is not active/i)
  })

  it('resubscribes when the existing browser subscription uses a rotated VAPID key', async () => {
    const oldUnsubscribe = vi.fn().mockResolvedValue(true)
    const oldSub = {
      endpoint: 'https://push.example/old',
      options: { applicationServerKey: new Uint8Array([9, 9, 9, 9]).buffer },
      unsubscribe: oldUnsubscribe,
    }
    const newSub = {
      endpoint: 'https://push.example/new',
      toJSON: () => ({
        endpoint: 'https://push.example/new',
        keys: { p256dh: 'new-p256', auth: 'new-auth' },
      }),
    }
    const subscribe = vi.fn().mockResolvedValue(newSub)
    const rpc = vi.fn().mockResolvedValue({ data: 'sub-new', error: null })
    const swContainer = {
      getRegistration: vi.fn().mockResolvedValue({
        pushManager: {
          getSubscription: vi.fn().mockResolvedValue(oldSub),
          subscribe,
        },
      }),
    }

    const res = await subscribeCurrentDevice({
      supabase: { rpc },
      vapidPublicKey: 'AQIDBA',
      swContainer,
      notificationApi: { permission: 'granted', requestPermission: vi.fn() },
      isOnline: true,
    })

    expect(oldUnsubscribe).toHaveBeenCalledTimes(1)
    expect(subscribe).toHaveBeenCalledTimes(1)
    expect(res.endpoint).toBe('https://push.example/new')
  })

  it('adds defence-in-depth user_id filter on subscription deletes when userId is known', async () => {
    const eqCalls = []
    const chain = {
      eq: vi.fn((col, val) => {
        eqCalls.push([col, val])
        return chain
      }),
      then: (resolve) => Promise.resolve({ error: null }).then(resolve),
    }
    const supabase = { from: vi.fn(() => ({ delete: () => chain })) }

    await removePushSubscription(supabase, 'sub-9', { userId: 'u-42' })
    expect(eqCalls).toEqual([
      ['id', 'sub-9'],
      ['user_id', 'u-42'],
    ])
  })

  it('surfaces Edge Function errors and zero-sent results honestly in sendTestPush', async () => {
    const failingSupabase = {
      rpc: vi.fn().mockResolvedValue({ data: 'outbox-err', error: null }),
      functions: {
        invoke: vi.fn().mockResolvedValue({ data: null, error: { message: 'FunctionsHttpError: 500' } }),
      },
    }
    await expect(sendTestPush(failingSupabase)).rejects.toThrow(/500/)

    const zeroSentSupabase = {
      rpc: vi.fn().mockResolvedValue({ data: 'outbox-0', error: null }),
      functions: {
        invoke: vi.fn().mockResolvedValue({ data: { ok: true, claimed: 1, sent: 0 }, error: null }),
      },
    }
    await expect(sendTestPush(zeroSentSupabase)).resolves.toEqual({
      ok: true,
      sent: 0,
      claimed: 1,
      outboxId: 'outbox-0',
    })

    const rpcErrSupabase = {
      rpc: vi.fn().mockResolvedValue({ data: null, error: { message: 'rate limited' } }),
    }
    await expect(sendTestPush(rpcErrSupabase)).rejects.toEqual({ message: 'rate limited' })

    const prefErrSupabase = {
      from: () => ({
        upsert: () => ({
          select: () => ({ single: () => Promise.resolve({ data: null, error: { message: 'db error' } }) }),
        }),
      }),
    }
    await expect(saveNotificationPreferences(prefErrSupabase, 'u1', { bills_enabled: false })).rejects.toEqual({
      message: 'db error',
    })
  })
})
