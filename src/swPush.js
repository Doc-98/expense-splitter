// Pure Web Push event handlers imported by src/sw.js.
// Kept in a separate module so Vitest can test payload parsing, URL
// sanitization, focus/navigation, and openWindow fallback directly.

const DEFAULT_TITLE = 'Spesa'
const DEFAULT_BODY = 'New activity in Spesa'
const DEFAULT_ICON = '/icon-192.png'

/**
 * Only allow same-origin relative paths starting with a single '/'.
 * Rejects protocol-relative URLs ('//evil.example'), external schemes,
 * and empty/non-string values to prevent open redirects from push data.
 */
export function sanitizeNotificationUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '/'
  const trimmed = rawUrl.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/'
  return trimmed
}

export function parsePushPayload(eventData) {
  if (!eventData) {
    return { title: DEFAULT_TITLE, body: DEFAULT_BODY, url: '/', tag: 'spesa-activity', icon: DEFAULT_ICON }
  }

  let parsed = null
  try {
    if (typeof eventData.json === 'function') {
      parsed = eventData.json()
    } else if (typeof eventData === 'string') {
      parsed = JSON.parse(eventData)
    } else if (typeof eventData === 'object') {
      parsed = eventData
    }
  } catch {
    const fallbackText = typeof eventData.text === 'function' ? eventData.text() : ''
    return {
      title: DEFAULT_TITLE,
      body: (fallbackText || '').trim() || DEFAULT_BODY,
      url: '/',
      tag: 'spesa-activity',
      icon: DEFAULT_ICON,
    }
  }

  const title = typeof parsed?.title === 'string' && parsed.title.trim() ? parsed.title.trim() : DEFAULT_TITLE
  const body = typeof parsed?.body === 'string' && parsed.body.trim() ? parsed.body.trim() : DEFAULT_BODY
  const url = sanitizeNotificationUrl(parsed?.url)
  const tag = typeof parsed?.tag === 'string' && parsed.tag.trim() ? parsed.tag.trim() : 'spesa-activity'
  const icon =
    typeof parsed?.icon === 'string' && parsed.icon.startsWith('/') && !parsed.icon.startsWith('//')
      ? parsed.icon
      : DEFAULT_ICON

  return { title, body, url, tag, icon }
}

export function handlePushEvent(swSelf, event) {
  const payload = parsePushPayload(event?.data)
  const promise = swSelf.registration.showNotification(payload.title, {
    body: payload.body,
    icon: payload.icon,
    tag: payload.tag,
    data: { url: payload.url },
  })
  if (typeof event?.waitUntil === 'function') {
    event.waitUntil(promise)
  }
  return promise
}

export function handleNotificationClick(swSelf, event) {
  if (typeof event?.notification?.close === 'function') {
    event.notification.close()
  }

  const url = sanitizeNotificationUrl(event?.notification?.data?.url)
  const origin = swSelf?.location?.origin || ''

  const promise = swSelf.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then(async (clientList) => {
      for (const client of clientList || []) {
        const sameOrigin = !origin || (typeof client.url === 'string' && client.url.startsWith(origin))
        if (!sameOrigin) continue
        if (typeof client.postMessage === 'function') {
          client.postMessage({ type: 'PUSH_NAVIGATE', url })
        }
        if (typeof client.focus === 'function') {
          await client.focus()
          return client
        }
      }
      if (typeof swSelf.clients.openWindow === 'function') {
        return swSelf.clients.openWindow(url)
      }
      return null
    })

  if (typeof event?.waitUntil === 'function') {
    event.waitUntil(promise)
  }
  return promise
}

export function registerPushHandlers(swSelf) {
  swSelf.addEventListener('push', (event) => {
    handlePushEvent(swSelf, event)
  })
  swSelf.addEventListener('notificationclick', (event) => {
    handleNotificationClick(swSelf, event)
  })
}
