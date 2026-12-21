// Black-box tests of supabase/functions/send-push/payload.js, from docs/brief/push-notifications.md.
// Lives in src/ because vitest.config.js only discovers tests there.
import { describe, expect, it } from 'vitest'
import {
  buildNotificationPayload,
  filterRecipients,
  formatCurrencyAmount,
  isInQuietHours,
  nextQuietHoursEnd,
} from '../../supabase/functions/send-push/payload.js'

const at = (iso) => new Date(iso)

describe('isInQuietHours', () => {
  const rome = (iso, start = '22:00', end = '08:00') => isInQuietHours(at(iso), 'Europe/Rome', start, end)

  it('wraps midnight for an overnight window (winter, UTC+1)', () => {
    expect(rome('2026-12-21T20:59:00Z')).toBe(false) // 21:59
    expect(rome('2026-12-21T21:30:00Z')).toBe(true) // 22:30
    expect(rome('2026-12-21T23:30:00Z')).toBe(true) // 00:30
    expect(rome('2026-12-22T06:59:00Z')).toBe(true) // 07:59
    expect(rome('2026-12-22T07:01:00Z')).toBe(false) // 08:01
    expect(rome('2026-12-22T11:00:00Z')).toBe(false) // 12:00
  })

  it('follows Rome summer time (UTC+2)', () => {
    expect(rome('2026-07-10T20:30:00Z')).toBe(true) // 22:30 CEST
    expect(rome('2026-07-10T06:30:00Z')).toBe(false) // 08:30 CEST
    expect(rome('2026-07-10T19:30:00Z')).toBe(false) // 21:30 CEST
  })

  it('handles a same-day window', () => {
    const q = (iso) => rome(iso, '13:00', '15:00')
    expect(q('2026-12-21T11:30:00Z')).toBe(false) // 12:30
    expect(q('2026-12-21T13:00:00Z')).toBe(true) // 14:00
    expect(q('2026-12-21T14:30:00Z')).toBe(false) // 15:30
    expect(q('2026-12-21T22:00:00Z')).toBe(false) // 23:00
  })

  it('accepts HH:MM:SS strings as the database returns them', () => {
    expect(rome('2026-12-21T21:30:00Z', '22:00:00', '08:00:00')).toBe(true)
    expect(rome('2026-12-21T11:00:00Z', '22:00:00', '08:00:00')).toBe(false)
  })

  it('is never quiet when start equals end', () => {
    for (const iso of ['2026-12-20T23:00:00Z', '2026-12-21T00:00:00Z', '2026-12-21T12:00:00Z']) {
      expect(rome(iso, '00:00', '00:00')).toBe(false)
      expect(rome(iso, '13:00', '13:00')).toBe(false)
    }
  })

  it.each([null, undefined, '', 'Not/AZone'])('falls back to Europe/Rome for time zone %s', (tz) => {
    expect(isInQuietHours(at('2026-07-10T20:30:00Z'), tz, '22:00', '08:00')).toBe(true) // 22:30 Rome
    expect(isInQuietHours(at('2026-07-10T19:30:00Z'), tz, '22:00', '08:00')).toBe(false) // 21:30 Rome
  })

  it('uses the given zone, not Rome', () => {
    const instant = at('2026-12-21T14:00:00Z') // 09:00 New York, 23:00 Tokyo
    expect(isInQuietHours(instant, 'America/New_York', '22:00', '08:00')).toBe(false)
    expect(isInQuietHours(instant, 'Asia/Tokyo', '22:00', '08:00')).toBe(true)
  })
})

describe('nextQuietHoursEnd', () => {
  const end = (iso, tz = 'Europe/Rome', s = '22:00', e = '08:00') => nextQuietHoursEnd(at(iso), tz, s, e).toISOString()

  it('returns tomorrow morning from before midnight', () => {
    expect(end('2026-12-21T22:30:00Z')).toBe('2026-12-22T07:00:00.000Z')
  })
  it('returns the same morning from after midnight', () => {
    expect(end('2026-12-22T05:00:37Z')).toBe('2026-12-22T07:00:00.000Z')
  })
  it('handles a same-day window', () => {
    expect(end('2026-12-21T13:00:00Z', 'Europe/Rome', '13:00', '15:00')).toBe('2026-12-21T14:00:00.000Z')
  })
  it('crosses the spring DST change', () => {
    expect(end('2026-03-28T22:00:00Z')).toBe('2026-03-29T06:00:00.000Z')
  })
  it('crosses the autumn DST change', () => {
    expect(end('2026-10-24T21:00:00Z')).toBe('2026-10-25T07:00:00.000Z')
  })
  it('uses the given zone, and Rome when invalid', () => {
    expect(end('2026-12-21T14:00:00Z', 'Asia/Tokyo')).toBe('2026-12-21T23:00:00.000Z')
    expect(end('2026-12-21T22:30:00Z', 'Not/AZone')).toBe('2026-12-22T07:00:00.000Z')
  })
  it('returns an instant that is no longer quiet', () => {
    const d = nextQuietHoursEnd(at('2026-12-21T22:30:00Z'), 'Europe/Rome', '22:00', '08:00')
    expect(isInQuietHours(d, 'Europe/Rome', '22:00', '08:00')).toBe(false)
  })
})

describe('formatCurrencyAmount', () => {
  it('formats EUR with two decimals', () => {
    const s = formatCurrencyAmount(12.5, 'EUR')
    expect(s).toMatch(/12[.,]50(?!\d)/)
    expect(s).toMatch(/€|EUR/)
  })
  it('formats USD', () => {
    const s = formatCurrencyAmount(7.05, 'USD')
    expect(s).toMatch(/7[.,]05(?!\d)/)
    expect(s).toMatch(/\$|USD/)
  })
  it('formats JPY with the yen sign, never a fraction of a yen', () => {
    const s = formatCurrencyAmount(1235, 'JPY')
    expect(s).toMatch(/1[,.\s]?235([.,]00)?(?![.,]?\d)/)
    expect(s).toMatch(/¥|￥|JPY/)
  })
  it('does not leak float error', () => {
    expect(formatCurrencyAmount(0.1 + 0.2, 'EUR')).toMatch(/0[.,]30(?!\d)/)
    expect(formatCurrencyAmount(19.99 * 3, 'EUR')).toMatch(/59[.,]97(?!\d)/)
  })
  it('formats zero and odd cents', () => {
    expect(formatCurrencyAmount(0, 'EUR')).toMatch(/0[.,]00/)
    expect(formatCurrencyAmount(0.01, 'EUR')).toMatch(/0[.,]01/)
  })
})

// The brief does not give the event object's field names; several likely spellings are supplied.
function event(type, extra = {}) {
  return {
    eventType: type,
    event_type: type,
    groupId: 'grp-abc',
    groupName: 'Lisbon Trip',
    billId: 'bill-xyz',
    currencyCode: 'EUR',
    actorName: 'Zelinda',
    billTitle: 'Secretpharmacy run',
    itemName: 'Secretitem',
    categoryName: 'Secretcategory',
    total: 4837.29,
    totalAmount: 4837.29,
    share: 1612.43,
    shareAmount: 1612.43,
    myShare: 1612.43,
    recipientShare: 1612.43,
    amount: 4837.29,
    fromName: 'Ottavio',
    toName: 'Brunella',
    spent: 4837.29,
    spentAmount: 4837.29,
    limit: 5000,
    limitAmount: 5000,
    thresholdPct: 80,
    actualPct: 96,
    ...extra,
  }
}

const LEAKS = /Secret|4[.,\s]?837|1[.,\s]?612|5[.,\s]?000|€|EUR|96%/

describe('buildNotificationPayload, private', () => {
  const cases = [
    ['bill_created', {}, 'Lisbon Trip', 'New bill added', '/groups/grp-abc/bills/bill-xyz'],
    ['payment_recorded', {}, 'Lisbon Trip', 'New payment recorded', '/groups/grp-abc/history'],
    ['recurring_bill_created', {}, 'Lisbon Trip', 'Scheduled bill added', '/groups/grp-abc/bills/bill-xyz'],
    ['budget_alert', { scope: 'group' }, 'Spesa', 'Lisbon Trip · Monthly budget update', '/groups/grp-abc/stats'],
    ['budget_alert', { scope: 'personal' }, 'Spesa', 'Personal monthly budget update', '/stats'],
    ['test_push', {}, 'Spesa', 'Push notifications are working on this device.', '/settings?section=notifications'],
  ]
  it.each(cases)('%s %o', (type, extra, title, body, url) => {
    const p = buildNotificationPayload(event(type, extra), 'private')
    expect(p).toMatchObject({ title, body, url })
    expect(typeof p.tag).toBe('string')
    expect(p.tag.length).toBeGreaterThan(0)
    expect(JSON.stringify(p)).not.toMatch(LEAKS)
  })

  it.each([undefined, null, 'bogus'])('treats privacy mode %s as private', (mode) => {
    const p = buildNotificationPayload(event('bill_created'), mode)
    expect(p.body).toBe('New bill added')
    expect(JSON.stringify(p)).not.toMatch(LEAKS)
  })
})

describe('buildNotificationPayload, detailed', () => {
  const build = (type, extra) => buildNotificationPayload(event(type, extra), 'detailed')

  it('bill_created names the actor, title, total and share', () => {
    const p = build('bill_created')
    expect(p.title).toBe('Lisbon Trip')
    expect(p.body).toMatch(/^Zelinda added Secretpharmacy run \(.*4[.,\s]?837[.,]29.*\) — your share .*1[.,\s]?612[.,]43/)
    expect(p.url).toBe('/groups/grp-abc/bills/bill-xyz')
  })
  it('bill_created omits the share when it is zero', () => {
    const p = build('bill_created', { share: 0, shareAmount: 0, myShare: 0, recipientShare: 0 })
    expect(p.body).toContain('Secretpharmacy run')
    expect(p.body).not.toContain('your share')
  })
  it('payment_recorded', () => {
    const p = build('payment_recorded')
    expect(p.title).toBe('Lisbon Trip')
    expect(p.body).toMatch(/^Ottavio paid Brunella .*4[.,\s]?837[.,]29/)
    expect(p.url).toBe('/groups/grp-abc/history')
  })
  it('recurring_bill_created', () => {
    const p = build('recurring_bill_created')
    expect(p.body).toMatch(/^Scheduled: Secretpharmacy run \(.*4[.,\s]?837[.,]29.*\)$/)
  })
  it('group budget at 80%', () => {
    const p = build('budget_alert', { scope: 'group' })
    expect(p.title).toBe('Lisbon Trip')
    expect(p.body).toMatch(/^Secretcategory is at 96% \(.*4[.,\s]?837[.,]29.* of .*5[.,\s]?000.*\)$/)
    expect(p.url).toBe('/groups/grp-abc/stats')
  })
  it('personal budget at 100%', () => {
    const p = build('budget_alert', { scope: 'personal', thresholdPct: 100, actualPct: 104 })
    expect(p.title).toBe('Personal budget')
    expect(p.body).toMatch(/^Secretcategory reached .*4[.,\s]?837[.,]29.* of .*5[.,\s]?000.* \(100%\)$/)
    expect(p.url).toBe('/stats')
  })
  it('formats in the group currency', () => {
    const p = build('payment_recorded', { currencyCode: 'JPY', amount: 1235 })
    expect(p.body).toMatch(/¥|￥|JPY/)
    expect(p.body).not.toContain('€')
  })
})

describe('filterRecipients', () => {
  const ids = ['ada', 'bo', 'cy']
  const run = (over) =>
    filterRecipients({
      eventType: 'bill_created',
      actorUserId: 'ada',
      candidateUserIds: ids,
      preferencesByUser: {},
      mutedByUser: {},
      ...over,
    })

  it.each(['bill_created', 'payment_recorded'])('excludes the actor for %s', (eventType) => {
    expect(run({ eventType })).toEqual(['bo', 'cy'])
  })
  it.each(['recurring_bill_created', 'test_push'])('keeps the actor for %s', (eventType) => {
    expect(run({ eventType })).toEqual(ids)
  })
  it('keeps the actor for a personal budget alert', () => {
    expect(run({ eventType: 'budget_alert', isPersonalScope: true, scope: 'personal', candidateUserIds: ['ada'] })).toEqual(['ada'])
  })
  it('excludes the actor from a group budget alert', () => {
    expect(run({ eventType: 'budget_alert', scope: 'group' })).toEqual(['bo', 'cy'])
  })
  it.each([
    ['bill_created', 'bills_enabled'],
    ['payment_recorded', 'payments_enabled'],
    ['recurring_bill_created', 'subscriptions_enabled'],
    ['budget_alert', 'budget_alerts_enabled'],
  ])('%s respects %s', (eventType, key) => {
    const out = run({ eventType, actorUserId: null, scope: 'group', preferencesByUser: { bo: { [key]: false } } })
    expect(out).toEqual(['ada', 'cy'])
  })
  it('drops users who muted the group', () => {
    expect(run({ mutedByUser: { cy: true } })).toEqual(['bo'])
  })
  it('handles nobody to notify', () => {
    expect(run({ candidateUserIds: [] })).toEqual([])
    expect(run({ candidateUserIds: ['ada'] })).toEqual([])
  })
})
