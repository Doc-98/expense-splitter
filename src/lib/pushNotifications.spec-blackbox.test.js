import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../supabaseClient', () => ({ supabase: {} }))

// Valid base64url for a 65-byte uncompressed P-256 point.
const VAPID = btoa(String.fromCharCode(4, ...Array.from({ length: 64 }, (_, i) => (i * 7) % 256)))
  .replace(/\+/g, '-')
  .replace(/\//g, '_')
  .replace(/=+$/, '')
const ENDPOINT = 'https://push.example/sub/abc'

let lib
async function load(key = VAPID) {
  vi.stubEnv('VITE_VAPID_PUBLIC_KEY', key)
  vi.resetModules()
  lib = await import('./pushNotifications')
}

function fakeSupabase({ results = {}, rpc = {} } = {}) {
  const calls = []
  const from = vi.fn((table) => {
    const entry = { table, ops: [] }
    calls.push(entry)
    const chain = new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === 'then') {
            return (res, rej) => {
              let result = results[table] ?? { data: null, error: null }
              // single()/maybeSingle() on a list fixture returns its first row
              if (entry.ops.some(([m]) => m === 'single' || m === 'maybeSingle') && Array.isArray(result.data)) {
                result = { ...result, data: result.data[0] ?? null }
              }
              return Promise.resolve(result).then(res, rej)
            }
          }
          return (...args) => {
            entry.ops.push([prop, args])
            return chain
          }
        },
      },
    )
    return chain
  })
  return {
    calls,
    from,
    rpc: vi.fn((name) => Promise.resolve(rpc[name] ?? { data: null, error: null })),
    functions: { invoke: vi.fn(() => Promise.resolve({ data: { ok: true, sent: 1 }, error: null })) },
    auth: { getSession: () => Promise.resolve({ data: { session: { access_token: 'jwt' } } }) },
  }
}
const opsOf = (sb, table) => sb.calls.filter((c) => c.table === table).flatMap((c) => c.ops)
const opNames = (sb, table) => opsOf(sb, table).map(([m]) => m)

function fakeSubscription() {
  const bytes = (s) => new TextEncoder().encode(s).buffer
  return {
    endpoint: ENDPOINT,
    getKey: (n) => bytes(n),
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'p-key', auth: 'a-key' } }),
    unsubscribe: vi.fn(() => Promise.resolve(true)),
  }
}

let restore = []
function define(obj, prop, value) {
  const old = Object.getOwnPropertyDescriptor(obj, prop)
  Object.defineProperty(obj, prop, { configurable: true, writable: true, value })
  restore.push(() => (old ? Object.defineProperty(obj, prop, old) : delete obj[prop]))
}

function browser({ existing = null, permission = 'default', answer = 'granted' } = {}) {
  const created = fakeSubscription()
  const pushManager = {
    getSubscription: vi.fn(() => Promise.resolve(existing)),
    subscribe: vi.fn(() => Promise.resolve(created)),
  }
  const registration = { pushManager }
  const container = { ready: Promise.resolve(registration), getRegistration: () => Promise.resolve(registration) }
  const Notification = { permission, requestPermission: vi.fn(() => Promise.resolve(answer)) }
  define(window.navigator, 'serviceWorker', container)
  define(window, 'PushManager', function PushManager() {})
  define(window, 'Notification', Notification)
  return { container, pushManager, Notification, created }
}

beforeEach(async () => {
  await load()
})
afterEach(() => {
  restore.reverse().forEach((fn) => fn())
  restore = []
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('pure helpers', () => {
  it('DEFAULT_NOTIFICATION_PREFERENCES matches the database defaults', () => {
    const d = lib.DEFAULT_NOTIFICATION_PREFERENCES
    expect(d).toMatchObject({
      bills_enabled: true,
      payments_enabled: true,
      subscriptions_enabled: true,
      budget_alerts_enabled: true,
      content_privacy: 'private',
      quiet_hours_enabled: false,
    })
    expect(d.quiet_hours_start).toMatch(/^22:00/)
    expect(d.quiet_hours_end).toMatch(/^08:00/)
  })
  it('urlBase64ToUint8Array decodes url-safe unpadded base64', () => {
    expect(Array.from(lib.urlBase64ToUint8Array('-_8'))).toEqual([251, 255])
    expect(Array.from(lib.urlBase64ToUint8Array('AQID'))).toEqual([1, 2, 3])
    const key = lib.urlBase64ToUint8Array(VAPID)
    expect(key).toBeInstanceOf(Uint8Array)
    expect(key).toHaveLength(65)
    expect(key[0]).toBe(4)
  })
  it.each([
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
    'Mozilla/5.0 (Android 15; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0',
    '',
    undefined,
  ])('detectDeviceLabel returns a non-blank label for %s', (ua) => {
    expect(lib.detectDeviceLabel(ua).trim()).not.toBe('')
  })
  it('getVapidPublicKey reads the env object', () => {
    expect(lib.getVapidPublicKey({ VITE_VAPID_PUBLIC_KEY: VAPID })).toBe(VAPID)
    expect(lib.getVapidPublicKey({})).toBe('')
  })
})

describe('getPushEnvironment', () => {
  it('does not throw in bare jsdom and reports not configured without a key', async () => {
    await load('')
    const env = lib.getPushEnvironment()
    expect(env.configured).toBe(false)
    expect(env.supported).toBe(false)
    expect(env.isIosNonStandalone).toBe(false)
    expect(env).toHaveProperty('permission')
  })
  it('reports configured, supported and the permission', () => {
    browser({ permission: 'denied' })
    expect(lib.getPushEnvironment()).toMatchObject({ configured: true, supported: true, permission: 'denied' })
  })
  it('flags an iOS Safari tab', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1',
    )
    define(window, 'matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    expect(lib.getPushEnvironment().isIosNonStandalone).toBe(true)
  })
})

describe('getCurrentDeviceEndpoint', () => {
  it('returns the endpoint, or null without a subscription', async () => {
    const withSub = browser({ existing: fakeSubscription() })
    await expect(lib.getCurrentDeviceEndpoint(withSub.container)).resolves.toBe(ENDPOINT)
    const without = browser()
    await expect(lib.getCurrentDeviceEndpoint(without.container)).resolves.toBeNull()
  })
})

describe('subscribeCurrentDevice', () => {
  const rpc = { upsert_push_subscription: { data: 'sub-1', error: null } }

  it('asks permission, subscribes with the VAPID key and persists through the RPC', async () => {
    const b = browser()
    const sb = fakeSupabase({ rpc })
    const out = await lib.subscribeCurrentDevice({ supabase: sb, isOnline: true })
    expect(b.Notification.requestPermission).toHaveBeenCalled()
    const opts = b.pushManager.subscribe.mock.calls[0][0]
    expect(opts.userVisibleOnly).toBe(true)
    expect(Array.from(opts.applicationServerKey)).toEqual(Array.from(lib.urlBase64ToUint8Array(VAPID)))
    expect(sb.rpc).toHaveBeenCalledWith(
      'upsert_push_subscription',
      expect.objectContaining({ p_endpoint: ENDPOINT, p_device_label: expect.any(String) }),
    )
    const args = sb.rpc.mock.calls[0][1]
    expect(args.p_p256dh).toBeTruthy()
    expect(args.p_auth).toBeTruthy()
    expect(out).toMatchObject({ id: 'sub-1', endpoint: ENDPOINT, deviceLabel: expect.any(String) })
  })
  it('refuses offline without prompting', async () => {
    const b = browser()
    const sb = fakeSupabase({ rpc })
    await expect(lib.subscribeCurrentDevice({ supabase: sb, isOnline: false })).rejects.toThrow()
    expect(b.Notification.requestPermission).not.toHaveBeenCalled()
    expect(sb.rpc).not.toHaveBeenCalled()
  })
  it('refuses without a VAPID key and never touches PushManager', async () => {
    await load('')
    const b = browser()
    const sb = fakeSupabase({ rpc })
    await expect(lib.subscribeCurrentDevice({ supabase: sb, isOnline: true })).rejects.toThrow()
    expect(b.pushManager.subscribe).not.toHaveBeenCalled()
    expect(b.Notification.requestPermission).not.toHaveBeenCalled()
  })
  it('does not subscribe when permission is denied', async () => {
    const b = browser({ answer: 'denied' })
    const sb = fakeSupabase({ rpc })
    await expect(lib.subscribeCurrentDevice({ supabase: sb, isOnline: true })).rejects.toThrow()
    expect(b.pushManager.subscribe).not.toHaveBeenCalled()
    expect(sb.rpc).not.toHaveBeenCalled()
  })
})

describe('unsubscribeCurrentDevice', () => {
  it('online: deletes the matching row and unsubscribes', async () => {
    const sub = fakeSubscription()
    browser({ existing: sub })
    const sb = fakeSupabase()
    await expect(lib.unsubscribeCurrentDevice({ supabase: sb, isOnline: true })).resolves.toBe(true)
    expect(opNames(sb, 'push_subscriptions')).toContain('delete')
    expect(opsOf(sb, 'push_subscriptions')).toContainEqual(['eq', ['endpoint', ENDPOINT]])
    expect(sub.unsubscribe).toHaveBeenCalled()
  })
  it('offline: unsubscribes locally without touching the database', async () => {
    const sub = fakeSubscription()
    browser({ existing: sub })
    const sb = fakeSupabase()
    await lib.unsubscribeCurrentDevice({ supabase: sb, isOnline: false })
    expect(sb.from).not.toHaveBeenCalled()
    expect(sub.unsubscribe).toHaveBeenCalled()
  })
  it('still unsubscribes locally when the delete fails', async () => {
    const sub = fakeSubscription()
    browser({ existing: sub })
    const sb = fakeSupabase()
    sb.from = vi.fn(() => {
      throw new TypeError('Failed to fetch')
    })
    await lib.unsubscribeCurrentDevice({ supabase: sb, isOnline: true }).catch(() => {})
    expect(sub.unsubscribe).toHaveBeenCalled()
  })
  it('resolves false with no subscription', async () => {
    browser()
    await expect(lib.unsubscribeCurrentDevice({ supabase: fakeSupabase(), isOnline: true })).resolves.toBe(false)
  })
  it('does not hang when no service worker is registered (it would block sign-out)', async () => {
    define(window.navigator, 'serviceWorker', {
      ready: new Promise(() => {}),
      getRegistration: () => Promise.resolve(undefined),
    })
    define(window, 'PushManager', function PushManager() {})
    const result = await Promise.race([
      lib.unsubscribeCurrentDevice({ supabase: fakeSupabase(), isOnline: true }).then(
        () => 'settled',
        () => 'settled',
      ),
      new Promise((r) => setTimeout(() => r('still pending after 4s'), 4000)),
    ])
    expect(result).toBe('settled')
  }, 8000)
})

describe('settings helpers', () => {
  it('fetchNotificationSettings reads both tables', async () => {
    const rows = [{ id: 's1', endpoint: ENDPOINT, device_label: 'Laptop' }]
    const sb = fakeSupabase({
      results: {
        notification_preferences: { data: [{ user_id: 'u1', bills_enabled: false }], error: null },
        push_subscriptions: { data: rows, error: null },
      },
    })
    const out = await lib.fetchNotificationSettings(sb, 'u1')
    expect(out.preferences.bills_enabled).toBe(false)
    expect(out.subscriptions).toEqual(rows)
  })
  it('fetchNotificationSettings returns defaults with no saved row', async () => {
    const sb = fakeSupabase({ results: { push_subscriptions: { data: [], error: null } } })
    const out = await lib.fetchNotificationSettings(sb, 'u1')
    expect(out.preferences).toMatchObject({ content_privacy: 'private', bills_enabled: true })
    expect(out.subscriptions).toEqual([])
  })
  it('saveNotificationPreferences writes the patch for the user', async () => {
    const sb = fakeSupabase()
    await lib.saveNotificationPreferences(sb, 'u1', { bills_enabled: false })
    const write = opsOf(sb, 'notification_preferences').find(([m]) => m === 'upsert')
    expect([write[1][0]].flat()[0]).toMatchObject({ user_id: 'u1', bills_enabled: false })
  })
  it('saveNotificationPreferences surfaces a database error', async () => {
    const sb = fakeSupabase({ results: { notification_preferences: { data: null, error: { message: 'nope' } } } })
    await expect(lib.saveNotificationPreferences(sb, 'u1', { bills_enabled: false })).rejects.toBeTruthy()
  })
  it('removePushSubscription deletes by id', async () => {
    const sb = fakeSupabase()
    await lib.removePushSubscription(sb, 's1')
    expect(opNames(sb, 'push_subscriptions')).toContain('delete')
    expect(opsOf(sb, 'push_subscriptions')).toContainEqual(['eq', ['id', 's1']])
  })
  it('fetchGroupMuted is false with no row and true when muted', async () => {
    await expect(lib.fetchGroupMuted(fakeSupabase(), 'u1', 'g1')).resolves.toBe(false)
    const sb = fakeSupabase({ results: { group_notification_settings: { data: [{ muted: true }], error: null } } })
    await expect(lib.fetchGroupMuted(sb, 'u1', 'g1')).resolves.toBe(true)
  })
  it('setGroupMuted writes (user, group, muted)', async () => {
    const sb = fakeSupabase()
    await lib.setGroupMuted(sb, 'u1', 'g1', true)
    const write = opsOf(sb, 'group_notification_settings').find(([m]) => m === 'upsert')
    expect([write[1][0]].flat()[0]).toMatchObject({ user_id: 'u1', group_id: 'g1', muted: true })
  })
  it('sendTestPush enqueues through the RPC', async () => {
    const sb = fakeSupabase({ rpc: { enqueue_test_push: { data: 'row-1', error: null } } })
    const out = await lib.sendTestPush(sb)
    expect(sb.rpc.mock.calls[0][0]).toBe('enqueue_test_push')
    expect(out.ok).toBe(true)
  })
  it('sendTestPush reports an RPC error', async () => {
    const sb = fakeSupabase({ rpc: { enqueue_test_push: { data: null, error: { message: 'rate limited' } } } })
    const out = await lib.sendTestPush(sb).catch(() => ({ ok: false }))
    expect(out.ok).toBe(false)
  })
})
