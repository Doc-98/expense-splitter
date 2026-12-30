// Client-side Web Push subscription lifecycle, preference persistence, and
// browser/iOS capability detection for Spesa.
//
// All environment dependencies (serviceWorker, Notification, VAPID key,
// userAgent) can be injected for deterministic unit testing in jsdom.

import { isIosSafari, isStandaloneDisplay } from './iosInstallHint'
import { createSaveQueue } from './saveQueue'

export const DEFAULT_NOTIFICATION_PREFERENCES = Object.freeze({
  bills_enabled: true,
  payments_enabled: true,
  subscriptions_enabled: true,
  budget_alerts_enabled: true,
  content_privacy: 'private',
  quiet_hours_enabled: false,
  quiet_hours_start: '22:00',
  quiet_hours_end: '08:00',
})

export function normalizeTimeValue(value, fallback = '22:00') {
  if (typeof value !== 'string') return fallback
  const match = value.trim().match(/^(\d{2}:\d{2})/)
  return match ? match[1] : fallback
}

export function normalizePreferences(row) {
  if (!row || typeof row !== 'object') {
    return { ...DEFAULT_NOTIFICATION_PREFERENCES }
  }
  return {
    bills_enabled: row.bills_enabled !== false,
    payments_enabled: row.payments_enabled !== false,
    subscriptions_enabled: row.subscriptions_enabled !== false,
    budget_alerts_enabled: row.budget_alerts_enabled !== false,
    content_privacy: row.content_privacy === 'detailed' ? 'detailed' : 'private',
    quiet_hours_enabled: Boolean(row.quiet_hours_enabled),
    quiet_hours_start: normalizeTimeValue(row.quiet_hours_start, DEFAULT_NOTIFICATION_PREFERENCES.quiet_hours_start),
    quiet_hours_end: normalizeTimeValue(row.quiet_hours_end, DEFAULT_NOTIFICATION_PREFERENCES.quiet_hours_end),
  }
}

export function getVapidPublicKey(env = import.meta.env) {
  const raw = env?.VITE_VAPID_PUBLIC_KEY
  return typeof raw === 'string' ? raw.trim() : ''
}

export function urlBase64ToUint8Array(base64String) {
  if (typeof base64String !== 'string' || !base64String.trim()) {
    throw new Error('VAPID public key is empty')
  }
  const clean = base64String.trim()
  const padding = '='.repeat((4 - (clean.length % 4)) % 4)
  const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = atob(base64)
  const output = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; i += 1) {
    output[i] = rawData.charCodeAt(i)
  }
  return output
}

export function detectDeviceLabel(userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '') {
  const ua = typeof userAgent === 'string' ? userAgent : ''
  let browser = 'Browser'
  if (/Edg\//i.test(ua)) browser = 'Edge'
  else if (/Firefox\//i.test(ua) || /FxiOS/i.test(ua)) browser = 'Firefox'
  else if (/Chrome\//i.test(ua) || /CriOS/i.test(ua)) browser = 'Chrome'
  else if (/Safari\//i.test(ua)) browser = 'Safari'

  let platform = ''
  if (/iPhone/i.test(ua)) platform = 'iPhone'
  else if (/iPad/i.test(ua)) platform = 'iPad'
  else if (/Android/i.test(ua)) platform = 'Android'
  else if (/Windows/i.test(ua)) platform = 'Windows'
  else if (/Macintosh|Mac OS X/i.test(ua)) platform = 'Mac'
  else if (/Linux/i.test(ua)) platform = 'Linux'

  return platform ? `${browser} on ${platform}` : browser
}

export function getPushEnvironment(deps = {}) {
  const env = deps.env ?? import.meta.env
  const configured = Boolean(getVapidPublicKey(env))

  const win = deps.windowObj ?? (typeof window !== 'undefined' ? window : null)
  const nav = deps.navigatorObj ?? (typeof navigator !== 'undefined' ? navigator : null)
  const notificationApi = deps.notificationApi ?? (typeof Notification !== 'undefined' ? Notification : null)

  const userAgent = nav?.userAgent || ''
  const maxTouchPoints = nav?.maxTouchPoints || 0
  const standalone = isStandaloneDisplay({
    standalone: nav?.standalone,
    displayModeStandalone: Boolean(win?.matchMedia?.('(display-mode: standalone)')?.matches),
  })
  const isIosNonStandalone = isIosSafari({ userAgent, maxTouchPoints }) && !standalone

  const hasServiceWorker = Boolean(nav && 'serviceWorker' in nav && nav.serviceWorker)
  const hasPushManager = Boolean(win && 'PushManager' in win)
  const hasNotification = Boolean(notificationApi && typeof notificationApi.requestPermission === 'function')
  const supported = hasServiceWorker && hasPushManager && hasNotification && !isIosNonStandalone
  const permission = hasNotification ? notificationApi.permission || 'default' : 'unsupported'

  return {
    configured,
    supported,
    isIosNonStandalone,
    permission,
  }
}

const SW_READY_TIMEOUT_MS = 4000

// Read-only / cleanup lookup: NEVER awaits `container.ready`, because `ready`
// never resolves when no service worker is registered (dev mode, blocked SW,
// or unregistered worker) and would hang sign-out or settings load forever.
async function getExistingSwRegistration(swContainer) {
  const container = swContainer ?? (typeof navigator !== 'undefined' ? navigator.serviceWorker : null)
  if (!container) return null
  if (typeof container.getRegistration === 'function') {
    const existing = await container.getRegistration()
    return existing || null
  }
  return null
}

// Subscribe-only lookup: checks `getRegistration()` first and falls back to
// `container.ready` raced against a short timeout so a newly-installing SW can
// finish activating without ever hanging indefinitely.
async function waitForSwRegistration(swContainer, timeoutMs = SW_READY_TIMEOUT_MS) {
  const container = swContainer ?? (typeof navigator !== 'undefined' ? navigator.serviceWorker : null)
  if (!container) return null
  const existing = await getExistingSwRegistration(container)
  if (existing) return existing
  if (!container.ready) return null

  let timerId = null
  try {
    return await Promise.race([
      Promise.resolve(container.ready).catch(() => null),
      new Promise((resolve) => {
        timerId = setTimeout(() => resolve(null), timeoutMs)
      }),
    ])
  } finally {
    if (timerId !== null) clearTimeout(timerId)
  }
}

function toUint8Array(keyBuffer) {
  if (!keyBuffer) return null
  if (keyBuffer instanceof Uint8Array) return keyBuffer
  if (ArrayBuffer.isView(keyBuffer)) {
    return new Uint8Array(keyBuffer.buffer, keyBuffer.byteOffset, keyBuffer.byteLength)
  }
  if (keyBuffer instanceof ArrayBuffer) {
    return new Uint8Array(keyBuffer)
  }
  return null
}

function applicationServerKeysMatch(existingKey, targetKey) {
  const a = toUint8Array(existingKey)
  const b = toUint8Array(targetKey)
  if (!a || !b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export async function getCurrentDeviceEndpoint(swContainer) {
  try {
    const reg = await getExistingSwRegistration(swContainer)
    if (!reg?.pushManager || typeof reg.pushManager.getSubscription !== 'function') return null
    const sub = await reg.pushManager.getSubscription()
    return sub?.endpoint || null
  } catch {
    return null
  }
}

export async function subscribeCurrentDevice({
  supabase,
  vapidPublicKey = getVapidPublicKey(),
  swContainer,
  notificationApi = typeof Notification !== 'undefined' ? Notification : null,
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  isOnline = true,
  readyTimeoutMs = SW_READY_TIMEOUT_MS,
} = {}) {
  if (!isOnline) {
    throw new Error("You're offline — reconnect to enable notifications.")
  }
  if (!vapidPublicKey) {
    throw new Error('Push notifications are not configured on this deployment.')
  }
  if (!notificationApi || typeof notificationApi.requestPermission !== 'function') {
    throw new Error('This browser does not support push notifications.')
  }

  const permission =
    notificationApi.permission === 'granted'
      ? 'granted'
      : await notificationApi.requestPermission()

  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Notifications are blocked for this site. Re-enable them in your browser or device settings.'
        : 'Notification permission was not granted.'
    )
  }

  const reg = await waitForSwRegistration(swContainer, readyTimeoutMs)
  if (!reg?.pushManager) {
    throw new Error('Service worker is not active yet — reload the app and try again.')
  }

  const targetServerKey = urlBase64ToUint8Array(vapidPublicKey)
  let sub = await reg.pushManager.getSubscription()
  if (sub && sub.options?.applicationServerKey && !applicationServerKeysMatch(sub.options.applicationServerKey, targetServerKey)) {
    // VAPID key rotated since this browser originally subscribed: revoke the
    // stale subscription and create a fresh one under the current key.
    try {
      if (typeof sub.unsubscribe === 'function') await sub.unsubscribe()
    } catch {
      // Proceed to subscribe with the new key even if local revoke failed.
    }
    sub = null
  }

  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: targetServerKey,
    })
  }

  const json = typeof sub.toJSON === 'function' ? sub.toJSON() : sub
  const endpoint = json?.endpoint || sub?.endpoint || ''
  const p256dh = json?.keys?.p256dh || ''
  const auth = json?.keys?.auth || ''
  const deviceLabel = detectDeviceLabel(userAgent)

  if (!endpoint || !p256dh || !auth) {
    throw new Error('Browser returned an incomplete push subscription.')
  }

  const { data: id, error } = await supabase.rpc('upsert_push_subscription', {
    p_endpoint: endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_device_label: deviceLabel,
  })
  if (error) throw error

  return { id, endpoint, deviceLabel }
}

// Removes this device's push subscription both from Supabase (when online) and
// from the browser's PushManager (even when offline, so the push service returns
// 410 Gone and the server auto-cleans the dead endpoint).
export async function unsubscribeCurrentDevice({
  supabase = null,
  swContainer,
  isOnline = true,
  userId = null,
} = {}) {
  try {
    const reg = await getExistingSwRegistration(swContainer)
    if (!reg?.pushManager || typeof reg.pushManager.getSubscription !== 'function') return false
    const sub = await reg.pushManager.getSubscription()
    if (!sub) return false

    const endpoint = sub.endpoint
    if (isOnline && supabase && endpoint) {
      try {
        let resolvedUserId = userId
        if (!resolvedUserId && typeof supabase.auth?.getSession === 'function') {
          const { data } = await supabase.auth.getSession()
          resolvedUserId = data?.session?.user?.id || null
        }
        let query = supabase.from('push_subscriptions').delete().eq('endpoint', endpoint)
        if (resolvedUserId && typeof query?.eq === 'function') {
          query = query.eq('user_id', resolvedUserId)
        }
        await query
      } catch {
        // Still unsubscribe locally so the endpoint becomes invalid at the push service.
      }
    }

    if (typeof sub.unsubscribe === 'function') {
      await sub.unsubscribe()
    }
    return true
  } catch {
    return false
  }
}

const saves = createSaveQueue()

export async function fetchNotificationSettings(supabase, userId) {
  await saves.settled()
  const [prefsRes, subsRes] = await Promise.all([
    supabase.from('notification_preferences').select('*').eq('user_id', userId).maybeSingle(),
    supabase
      .from('push_subscriptions')
      .select('id, endpoint, device_label, created_at, last_used_at, last_error_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false }),
  ])
  if (prefsRes.error) throw prefsRes.error
  if (subsRes.error) throw subsRes.error

  return {
    preferences: normalizePreferences(prefsRes.data),
    subscriptions: subsRes.data || [],
  }
}

// The whole row each time, so the order matters.
export const saveNotificationPreferences = (supabase, userId, patch) => saves.run(() => save(supabase, userId, patch))
async function save(supabase, userId, patch) {
  const next = normalizePreferences(patch)
  const payload = {
    user_id: userId,
    ...next,
    updated_at: new Date().toISOString(),
  }
  const { data, error } = await supabase
    .from('notification_preferences')
    .upsert(payload, { onConflict: 'user_id' })
    .select('*')
    .single()
  if (error) throw error
  return normalizePreferences(data)
}

export async function removePushSubscription(
  supabase,
  subscriptionId,
  { userId = null, currentEndpoint = null, subscriptionEndpoint = null, swContainer } = {}
) {
  let query = supabase.from('push_subscriptions').delete().eq('id', subscriptionId)
  if (userId && typeof query?.eq === 'function') {
    query = query.eq('user_id', userId)
  }
  const { error } = await query
  if (error) throw error

  if (currentEndpoint && subscriptionEndpoint && currentEndpoint === subscriptionEndpoint) {
    try {
      const reg = await getExistingSwRegistration(swContainer)
      const sub = await reg?.pushManager?.getSubscription?.()
      if (sub && sub.endpoint === currentEndpoint && typeof sub.unsubscribe === 'function') {
        await sub.unsubscribe()
      }
    } catch {
      // Server row is already deleted; local browser cleanup is best-effort.
    }
  }
}

export async function fetchGroupMuted(supabase, userId, groupId) {
  const { data, error } = await supabase
    .from('group_notification_settings')
    .select('muted')
    .eq('user_id', userId)
    .eq('group_id', groupId)
    .maybeSingle()
  if (error) throw error
  return Boolean(data?.muted)
}

export async function setGroupMuted(supabase, userId, groupId, muted) {
  const nextMuted = Boolean(muted)
  const { error } = await supabase.from('group_notification_settings').upsert(
    {
      user_id: userId,
      group_id: groupId,
      muted: nextMuted,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,group_id' }
  )
  if (error) throw error
  return nextMuted
}

export async function sendTestPush(supabase) {
  const { data: outboxId, error: rpcError } = await supabase.rpc('enqueue_test_push')
  if (rpcError) throw rpcError

  if (supabase.functions && typeof supabase.functions.invoke === 'function') {
    const { data, error: fnError } = await supabase.functions.invoke('send-push', {
      body: { test_outbox_id: outboxId },
    })
    if (fnError) {
      throw new Error(
        fnError.message || 'Could not reach the push notification service. Please try again later.'
      )
    }
    if (data?.error || data?.ok === false) {
      throw new Error(data?.error || 'Push notification delivery failed on the server.')
    }
    return {
      ok: true,
      sent: Number(data?.sent ?? 0),
      claimed: Number(data?.claimed ?? 0),
      outboxId,
    }
  }

  return { ok: true, queued: true, outboxId }
}
