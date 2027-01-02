// Pure notification formatting, quiet-hours, and recipient-filtering logic for
// the `send-push` Edge Function. Kept dependency-free ESM JavaScript so Vitest
// can test every privacy, currency, quiet-hours, and recipient rule directly.

export const DEFAULT_TIME_ZONE = 'Europe/Rome'

const CURRENCY_SYMBOLS = {
  EUR: '€',
  USD: '$',
  GBP: '£',
  CHF: 'CHF ',
  JPY: '¥',
  CAD: 'CA$',
  AUD: 'A$',
  SEK: 'kr ',
  NOK: 'kr ',
  DKK: 'kr ',
  PLN: 'zł ',
  CZK: 'Kč ',
}

export function resolveTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone.trim()) return DEFAULT_TIME_ZONE
  const trimmed = timeZone.trim()
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: trimmed })
    return trimmed
  } catch {
    return DEFAULT_TIME_ZONE
  }
}

export function parseTimeMinutes(timeStr) {
  if (typeof timeStr !== 'string') return null
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/)
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null
  return hours * 60 + minutes
}

function getLocalMinutes(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const hourPart = parts.find((p) => p.type === 'hour')?.value
  const minutePart = parts.find((p) => p.type === 'minute')?.value
  const hour = Number(hourPart) % 24
  const minute = Number(minutePart)
  return hour * 60 + minute
}

export function isInQuietHours(nowDate, timeZone, startTime, endTime) {
  const start = parseTimeMinutes(startTime)
  const end = parseTimeMinutes(endTime)
  if (start === null || end === null || start === end) return false

  const date = nowDate instanceof Date ? nowDate : new Date(nowDate)
  if (Number.isNaN(date.getTime())) return false

  const tz = resolveTimeZone(timeZone)
  const current = getLocalMinutes(date, tz)
  if (start < end) {
    return current >= start && current < end
  }
  return current >= start || current < end
}

export function nextQuietHoursEnd(nowDate, timeZone, startTime, endTime) {
  const date = nowDate instanceof Date ? nowDate : new Date(nowDate)
  if (Number.isNaN(date.getTime())) return new Date()

  const tz = resolveTimeZone(timeZone)
  if (!isInQuietHours(date, tz, startTime, endTime)) {
    return new Date(date.getTime())
  }

  // Round up to the next whole minute, then advance in 15-minute coarse hops
  // until outside quiet hours, and binary/linear refine to the exact minute.
  // This handles DST transitions (23-hour and 25-hour days) accurately.
  const baseMs = Math.ceil(date.getTime() / 60000) * 60000
  const maxMinutes = 26 * 60
  let coarseEnd = maxMinutes
  for (let offset = 15; offset <= maxMinutes; offset += 15) {
    const candidate = new Date(baseMs + offset * 60000)
    if (!isInQuietHours(candidate, tz, startTime, endTime)) {
      coarseEnd = offset
      break
    }
  }
  const refineStart = Math.max(1, coarseEnd - 15)
  for (let offset = refineStart; offset <= coarseEnd; offset += 1) {
    const candidate = new Date(baseMs + offset * 60000)
    if (!isInQuietHours(candidate, tz, startTime, endTime)) {
      return candidate
    }
  }
  return new Date(baseMs + maxMinutes * 60000)
}

export function formatCurrencyAmount(amount, currencyCode = 'EUR') {
  const code = typeof currencyCode === 'string' && /^[A-Z]{3}$/.test(currencyCode.trim().toUpperCase())
    ? currencyCode.trim().toUpperCase()
    : 'EUR'
  const num = Number(amount)
  const rounded = Number.isFinite(num) ? Math.round(num * 100) / 100 : 0
  const normalized = Math.abs(rounded) < 0.005 ? 0 : rounded
  const sign = normalized < 0 ? '-' : ''
  const symbol = CURRENCY_SYMBOLS[code] ?? `${code} `
  return `${sign}${symbol}${Math.abs(normalized).toFixed(2)}`
}

function prefKeyForEvent(eventType) {
  switch (eventType) {
    case 'bill_created':
    case 'everybody_picked':
    case 'picked_as_you':
      return 'bills_enabled'
    case 'payment_recorded':
      return 'payments_enabled'
    case 'recurring_bill_created':
      return 'subscriptions_enabled'
    case 'budget_alert':
      return 'budget_alerts_enabled'
    default:
      return null
  }
}

export function filterRecipients({
  eventType,
  actorUserId = null,
  candidateUserIds = [],
  preferencesByUser = {},
  mutedByUser = {},
  isPersonalScope = false,
}) {
  const seen = new Set()
  const result = []
  const prefKey = prefKeyForEvent(eventType)
  const excludeActor =
    eventType === 'bill_created' ||
    eventType === 'everybody_picked' ||
    eventType === 'payment_recorded' ||
    (eventType === 'budget_alert' && !isPersonalScope && Boolean(actorUserId))
  const checkGroupMute =
    eventType === 'bill_created' ||
    eventType === 'everybody_picked' ||
    eventType === 'picked_as_you' ||
    eventType === 'payment_recorded' ||
    eventType === 'recurring_bill_created' ||
    (eventType === 'budget_alert' && !isPersonalScope)

  for (const rawId of candidateUserIds) {
    if (typeof rawId !== 'string' || !rawId) continue
    if (seen.has(rawId)) continue
    seen.add(rawId)

    if (excludeActor && actorUserId && rawId === actorUserId) continue
    if (checkGroupMute && mutedByUser[rawId] === true) continue

    if (prefKey) {
      const prefs = preferencesByUser[rawId]
      if (prefs && prefs[prefKey] === false) continue
    }
    result.push(rawId)
  }

  return result
}

export function buildNotificationPayload(event, privacyMode = 'private') {
  const mode = privacyMode === 'detailed' ? 'detailed' : 'private'
  const groupName = (event?.groupName || 'Spesa').trim() || 'Spesa'
  const groupId = event?.groupId || ''
  const billId = event?.billId || ''
  const currencyCode = event?.currencyCode || 'EUR'

  switch (event?.eventType) {
    case 'test_push':
      return {
        title: 'Spesa',
        body: 'Push notifications are working on this device.',
        url: '/settings?section=notifications',
        tag: 'spesa-test',
      }

    case 'bill_created': {
      const url = groupId && billId ? `/groups/${groupId}/bills/${billId}` : groupId ? `/groups/${groupId}` : '/'
      const tag = billId ? `bill-${billId}` : `bill-${groupId}`
      if (mode === 'private') {
        return { title: groupName, body: 'New bill added', url, tag }
      }
      const actor = (event?.actorName || 'Someone').trim() || 'Someone'
      const title = (event?.billTitle || 'a bill').trim() || 'a bill'
      const total = formatCurrencyAmount(event?.totalAmount, currencyCode)
      const share = Number(event?.recipientShare)
      const shareSuffix =
        Number.isFinite(share) && share > 0
          ? ` — your share ${formatCurrencyAmount(share, currencyCode)}`
          : ''
      return {
        title: groupName,
        body: `${actor} added ${title} (${total})${shareSuffix}`,
        url,
        tag,
      }
    }

    // Everybody on a bill has picked their own items.
    case 'everybody_picked': {
      const url = `/groups/${groupId}/bills/${billId}`
      const tag = `picked-${billId}`
      if (mode === 'private') {
        return { title: groupName, body: 'Everybody has picked their items', url, tag }
      }
      const title = (event?.billTitle || 'a bill').trim() || 'a bill'
      const part = formatCurrencyAmount(event?.recipientShare, currencyCode)
      return { title: groupName, body: `Everybody has picked on ${title}. Your part is ${part}`, url, tag }
    }

    // Somebody with the bill's link said they're you, without signing in.
    case 'picked_as_you': {
      const url = `/groups/${groupId}/bills/${billId}/pick`
      const tag = `picked-as-you-${billId}`
      if (mode === 'private') {
        return { title: groupName, body: 'Somebody picked items as you, without signing in', url, tag }
      }
      const title = (event?.billTitle || 'a bill').trim() || 'a bill'
      return { title: groupName, body: `Somebody picked as you on ${title}, without signing in`, url, tag }
    }

    case 'payment_recorded': {
      const url = groupId ? `/groups/${groupId}/history` : '/'
      const tag = event?.paymentId ? `payment-${event.paymentId}` : `payment-${groupId}`
      if (mode === 'private') {
        return { title: groupName, body: 'New payment recorded', url, tag }
      }
      const fromName = (event?.fromName || 'Someone').trim() || 'Someone'
      const toName = (event?.toName || 'someone').trim() || 'someone'
      const amount = formatCurrencyAmount(event?.amount, currencyCode)
      return {
        title: groupName,
        body: `${fromName} paid ${toName} ${amount}`,
        url,
        tag,
      }
    }

    case 'recurring_bill_created': {
      const url = groupId && billId ? `/groups/${groupId}/bills/${billId}` : groupId ? `/groups/${groupId}` : '/'
      const tag = billId ? `recurring-${billId}` : `recurring-${groupId}`
      if (mode === 'private') {
        return { title: groupName, body: 'Scheduled bill added', url, tag }
      }
      const title = (event?.billTitle || 'Recurring bill').trim() || 'Recurring bill'
      const total = formatCurrencyAmount(event?.totalAmount, currencyCode)
      return {
        title: groupName,
        body: `Scheduled: ${title} (${total})`,
        url,
        tag,
      }
    }

    case 'budget_alert': {
      const isGroup = event?.scope === 'group'
      const url = isGroup && groupId ? `/groups/${groupId}/stats` : '/stats'
      const thresholdPct = Number(event?.thresholdPct) >= 100 ? 100 : 80
      const tag = `budget-${event?.scope || 'personal'}-${event?.categoryKey || 'all'}-${thresholdPct}`
      if (mode === 'private') {
        return {
          title: 'Spesa',
          body: isGroup ? `${groupName} · Monthly budget update` : 'Personal monthly budget update',
          url,
          tag,
        }
      }
      const category = (event?.categoryName || 'Budget').trim() || 'Budget'
      const spent = formatCurrencyAmount(event?.spentAmount, currencyCode)
      const limit = formatCurrencyAmount(event?.limitAmount, currencyCode)
      const actualPct = Number.isFinite(Number(event?.actualPct))
        ? Math.round(Number(event.actualPct))
        : thresholdPct
      return {
        title: isGroup ? groupName : 'Personal budget',
        body:
          thresholdPct >= 100
            ? `${category} reached ${spent} of ${limit} (100%)`
            : `${category} is at ${actualPct}% (${spent} of ${limit})`,
        url,
        tag,
      }
    }

    default:
      return {
        title: 'Spesa',
        body: 'New activity in Spesa',
        url: '/',
        tag: 'spesa-activity',
      }
  }
}
