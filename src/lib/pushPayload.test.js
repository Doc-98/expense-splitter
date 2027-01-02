import { describe, it, expect, vi } from 'vitest'
import {
  isInQuietHours,
  nextQuietHoursEnd,
  formatCurrencyAmount,
  buildNotificationPayload,
  filterRecipients,
} from '../../supabase/functions/send-push/payload.js'
import {
  PUSH_TTL_SECONDS,
  drainOutboxRows,
  processBudgetAlertsForGroup,
} from '../../supabase/functions/send-push/dispatch.js'

describe('send-push payload, privacy, quiet hours, and recipients', () => {
  describe('quiet hours', () => {
    it('handles overnight quiet hours wrapping midnight in the user time zone', () => {
      // 2026-01-15T22:30:00+01:00 (Europe/Rome winter UTC+1) -> 21:30Z
      expect(isInQuietHours(new Date('2026-01-15T21:30:00Z'), 'Europe/Rome', '22:00', '08:00')).toBe(true)
      // 07:59 local (06:59Z) -> still quiet
      expect(isInQuietHours(new Date('2026-01-16T06:59:00Z'), 'Europe/Rome', '22:00', '08:00')).toBe(true)
      // 08:00 local (07:00Z) -> outside quiet hours
      expect(isInQuietHours(new Date('2026-01-16T07:00:00Z'), 'Europe/Rome', '22:00', '08:00')).toBe(false)
      // 14:00 local (13:00Z) -> outside quiet hours
      expect(isInQuietHours(new Date('2026-01-15T13:00:00Z'), 'Europe/Rome', '22:00', '08:00')).toBe(false)
    })

    it('handles same-day quiet hours, HH:MM:SS, equal start/end, summer time, zones, and invalid zone fallback', () => {
      expect(isInQuietHours(new Date('2026-01-15T12:30:00Z'), 'Europe/Rome', '13:00', '15:00')).toBe(true)
      expect(isInQuietHours(new Date('2026-01-15T14:00:00Z'), 'Europe/Rome', '13:00', '15:00')).toBe(false)
      expect(isInQuietHours(new Date('2026-07-10T20:30:00Z'), 'Europe/Rome', '22:00', '08:00')).toBe(true)
      expect(isInQuietHours(new Date('2026-07-10T19:30:00Z'), 'Europe/Rome', '22:00', '08:00')).toBe(false)
      expect(isInQuietHours(new Date('2026-12-21T21:30:00Z'), 'Europe/Rome', '22:00:00', '08:00:00')).toBe(true)
      expect(isInQuietHours(new Date('2026-01-15T21:30:00Z'), 'Europe/Rome', '22:00', '22:00')).toBe(false)
      for (const tz of [null, undefined, '', 'Not/AZone']) {
        expect(isInQuietHours(new Date('2026-01-15T21:30:00Z'), tz, '22:00', '08:00')).toBe(true)
      }
      const instant = new Date('2026-12-21T14:00:00Z') // 09:00 NY, 23:00 Tokyo
      expect(isInQuietHours(instant, 'America/New_York', '22:00', '08:00')).toBe(false)
      expect(isInQuietHours(instant, 'Asia/Tokyo', '22:00', '08:00')).toBe(true)
    })

    it('computes exact nextQuietHoursEnd across midnight, same-day, zones, and spring/autumn DST transitions', () => {
      // 2026-01-15 22:30 Rome -> 2026-01-16 08:00 Rome (07:00Z)
      const winterEnd = nextQuietHoursEnd(new Date('2026-01-15T21:30:00Z'), 'Europe/Rome', '22:00', '08:00')
      expect(winterEnd.toISOString()).toBe('2026-01-16T07:00:00.000Z')
      expect(isInQuietHours(winterEnd, 'Europe/Rome', '22:00', '08:00')).toBe(false)

      // Same morning after midnight + same-day window
      expect(nextQuietHoursEnd(new Date('2026-12-22T05:00:37Z'), 'Europe/Rome', '22:00', '08:00').toISOString()).toBe(
        '2026-12-22T07:00:00.000Z'
      )
      expect(nextQuietHoursEnd(new Date('2026-12-21T13:00:00Z'), 'Europe/Rome', '13:00', '15:00').toISOString()).toBe(
        '2026-12-21T14:00:00.000Z'
      )

      // Europe/Rome DST spring forward (2026-03-29) and autumn fall back (2026-10-25)
      expect(nextQuietHoursEnd(new Date('2026-03-28T22:00:00Z'), 'Europe/Rome', '22:00', '08:00').toISOString()).toBe(
        '2026-03-29T06:00:00.000Z'
      )
      expect(nextQuietHoursEnd(new Date('2026-10-24T21:00:00Z'), 'Europe/Rome', '22:00', '08:00').toISOString()).toBe(
        '2026-10-25T07:00:00.000Z'
      )

      // Non-Rome zone & invalid zone fallback
      expect(nextQuietHoursEnd(new Date('2026-12-21T14:00:00Z'), 'Asia/Tokyo', '22:00', '08:00').toISOString()).toBe(
        '2026-12-21T23:00:00.000Z'
      )
      expect(nextQuietHoursEnd(new Date('2026-12-21T22:30:00Z'), 'Not/AZone', '22:00', '08:00').toISOString()).toBe(
        '2026-12-22T07:00:00.000Z'
      )
    })
  })

  describe('formatCurrencyAmount', () => {
    it('formats amounts in the group currency code and preserves negative signs', () => {
      expect(formatCurrencyAmount(42.5, 'EUR')).toBe('€42.50')
      expect(formatCurrencyAmount(1200, 'JPY')).toBe('¥1200.00')
      expect(formatCurrencyAmount(19.99, 'USD')).toBe('$19.99')
      expect(formatCurrencyAmount(15, 'CHF')).toBe('CHF 15.00')
      expect(formatCurrencyAmount(-12.5, 'EUR')).toBe('-€12.50')
      expect(formatCurrencyAmount(-0.001, 'EUR')).toBe('€0.00')
      expect(formatCurrencyAmount(0.1 + 0.2, 'EUR')).toBe('€0.30')
      expect(formatCurrencyAmount(19.99 * 3, 'EUR')).toBe('€59.97')
      expect(formatCurrencyAmount(0, 'EUR')).toBe('€0.00')
      expect(formatCurrencyAmount(0.01, 'EUR')).toBe('€0.01')
    })
  })

  describe('buildNotificationPayload', () => {
    it('omits titles, amounts, and categories in private mode', () => {
      const bill = buildNotificationPayload(
        {
          eventType: 'bill_created',
          groupId: 'g1',
          groupName: 'Household',
          billId: 'b1',
          billTitle: 'Lidl',
          actorName: 'Marta',
          totalAmount: 42.5,
          recipientShare: 14.17,
          currencyCode: 'EUR',
        },
        'private'
      )
      expect(bill).toEqual({
        title: 'Household',
        body: 'New bill added',
        url: '/groups/g1/bills/b1',
        tag: 'bill-b1',
      })
      expect(bill.body).not.toContain('42.50')
      expect(bill.body).not.toContain('Lidl')

      const budget = buildNotificationPayload(
        {
          eventType: 'budget_alert',
          scope: 'personal',
          categoryKey: 'groceries',
          categoryName: 'Groceries',
          spentAmount: 180,
          limitAmount: 200,
          thresholdPct: 80,
          actualPct: 90,
          currencyCode: 'EUR',
        },
        'private'
      )
      expect(budget.body).toBe('Personal monthly budget update')
      expect(budget.body).not.toContain('Groceries')
      expect(budget.body).not.toContain('180')

      for (const badMode of [undefined, null, 'bogus']) {
        const fallback = buildNotificationPayload(
          { eventType: 'bill_created', groupId: 'g1', groupName: 'Trip', billId: 'b1', billTitle: 'Secret', totalAmount: 99 },
          badMode
        )
        expect(fallback.body).toBe('New bill added')
        expect(JSON.stringify(fallback)).not.toMatch(/Secret|99|€/)
      }

      expect(
        buildNotificationPayload({ eventType: 'payment_recorded', groupId: 'g1', groupName: 'Trip', amount: 50 }, 'private')
      ).toMatchObject({ title: 'Trip', body: 'New payment recorded', url: '/groups/g1/history' })
      expect(
        buildNotificationPayload(
          { eventType: 'recurring_bill_created', groupId: 'g1', groupName: 'Trip', billId: 'b1', billTitle: 'Rent', totalAmount: 900 },
          'private'
        )
      ).toMatchObject({ title: 'Trip', body: 'Scheduled bill added', url: '/groups/g1/bills/b1' })
      expect(
        buildNotificationPayload({ eventType: 'budget_alert', scope: 'group', groupId: 'g1', groupName: 'Trip', categoryName: 'Food' }, 'private')
      ).toMatchObject({ title: 'Spesa', body: 'Trip · Monthly budget update', url: '/groups/g1/stats' })
      expect(buildNotificationPayload({ eventType: 'test_push' }, 'private')).toMatchObject({
        title: 'Spesa',
        body: 'Push notifications are working on this device.',
        url: '/settings?section=notifications',
      })
    })

    it('formats full details in detailed mode for bills, payments, recurring, and budgets', () => {
      const bill = buildNotificationPayload(
        {
          eventType: 'bill_created',
          groupId: 'g1',
          groupName: 'Tokyo Trip',
          billId: 'b2',
          billTitle: 'Ramen',
          actorName: 'Marta',
          totalAmount: 3000,
          recipientShare: 1500,
          currencyCode: 'JPY',
        },
        'detailed'
      )
      expect(bill.body).toBe('Marta added Ramen (¥3000.00) — your share ¥1500.00')

      const billZeroShare = buildNotificationPayload(
        {
          eventType: 'bill_created',
          groupId: 'g1',
          groupName: 'Tokyo Trip',
          billId: 'b2',
          billTitle: 'Ramen',
          actorName: 'Marta',
          totalAmount: 3000,
          recipientShare: 0,
          currencyCode: 'JPY',
        },
        'detailed'
      )
      expect(billZeroShare.body).toBe('Marta added Ramen (¥3000.00)')
      expect(billZeroShare.body).not.toContain('your share')

      const payment = buildNotificationPayload(
        {
          eventType: 'payment_recorded',
          groupId: 'g1',
          groupName: 'Household',
          paymentId: 'p1',
          fromName: 'Luca',
          toName: 'Marta',
          amount: 25,
          currencyCode: 'EUR',
        },
        'detailed'
      )
      expect(payment.body).toBe('Luca paid Marta €25.00')
      expect(payment.url).toBe('/groups/g1/history')

      const recurring = buildNotificationPayload(
        {
          eventType: 'recurring_bill_created',
          groupId: 'g1',
          groupName: 'Household',
          billId: 'b3',
          billTitle: 'Internet',
          totalAmount: 30,
          currencyCode: 'EUR',
        },
        'detailed'
      )
      expect(recurring.body).toBe('Scheduled: Internet (€30.00)')

      const budget100 = buildNotificationPayload(
        {
          eventType: 'budget_alert',
          scope: 'group',
          groupId: 'g1',
          groupName: 'Household',
          categoryKey: 'c1',
          categoryName: 'Groceries',
          spentAmount: 210,
          limitAmount: 200,
          thresholdPct: 100,
          actualPct: 105,
          currencyCode: 'EUR',
        },
        'detailed'
      )
      expect(budget100.body).toBe('Groceries reached €210.00 of €200.00 (100%)')
      expect(budget100.url).toBe('/groups/g1/stats')

      const budget80 = buildNotificationPayload(
        {
          eventType: 'budget_alert',
          scope: 'group',
          groupId: 'g1',
          groupName: 'Household',
          categoryKey: 'c1',
          categoryName: 'Groceries',
          spentAmount: 170,
          limitAmount: 200,
          thresholdPct: 80,
          actualPct: 85,
          currencyCode: 'EUR',
        },
        'detailed'
      )
      expect(budget80.body).toBe('Groceries is at 85% (€170.00 of €200.00)')

      const personalBudget100 = buildNotificationPayload(
        {
          eventType: 'budget_alert',
          scope: 'personal',
          categoryKey: 'groceries',
          categoryName: 'Groceries',
          spentAmount: 205,
          limitAmount: 200,
          thresholdPct: 100,
          actualPct: 102,
          currencyCode: 'EUR',
        },
        'detailed'
      )
      expect(personalBudget100.title).toBe('Personal budget')
      expect(personalBudget100.body).toBe('Groceries reached €205.00 of €200.00 (100%)')
      expect(personalBudget100.url).toBe('/stats')
    })
  })

  describe('picking your own items', () => {
    const event = { groupId: 'g1', groupName: 'Trip', billId: 'b1', billTitle: 'Market', recipientShare: 9.67, currencyCode: 'EUR' }

    it('says nothing of the bill in private mode, and opens the right page', () => {
      expect(buildNotificationPayload({ ...event, eventType: 'everybody_picked' }, 'private')).toEqual({
        title: 'Trip',
        body: 'Everybody has picked their items',
        url: '/groups/g1/bills/b1',
        tag: 'picked-b1',
      })
      expect(buildNotificationPayload({ ...event, eventType: 'picked_as_you' }, 'private')).toEqual({
        title: 'Trip',
        body: 'Somebody picked items as you, without signing in',
        url: '/groups/g1/bills/b1/pick',
        tag: 'picked-as-you-b1',
      })
    })

    it('names the bill in detailed mode', () => {
      expect(buildNotificationPayload({ ...event, eventType: 'everybody_picked' }, 'detailed').body).toBe(
        'Everybody has picked on Market. Your part is €9.67'
      )
      expect(buildNotificationPayload({ ...event, eventType: 'picked_as_you' }, 'detailed').body).toBe(
        'Somebody picked as you on Market, without signing in'
      )
    })

    it('follows the switch for new bills and the group’s mute', () => {
      for (const eventType of ['everybody_picked', 'picked_as_you']) {
        expect(
          filterRecipients({
            eventType,
            candidateUserIds: ['u1', 'u2', 'u3'],
            preferencesByUser: { u2: { bills_enabled: false } },
            mutedByUser: { u3: true },
          })
        ).toEqual(['u1'])
      }
      expect(filterRecipients({ eventType: 'everybody_picked', actorUserId: 'u1', candidateUserIds: ['u1', 'u2'] })).toEqual(['u2'])
    })
  })

  describe('filterRecipients', () => {
    it('excludes actor, muted members, and users who turned off the event type', () => {
      const recipients = filterRecipients({
        eventType: 'bill_created',
        actorUserId: 'u1',
        candidateUserIds: ['u1', 'u2', 'u3', 'u4', 'u2'],
        preferencesByUser: {
          u2: { bills_enabled: true },
          u3: { bills_enabled: false },
        },
        mutedByUser: {
          u4: true,
        },
      })
      expect(recipients).toEqual(['u2'])
    })

    it('does not exclude actor for recurring bills or personal budget alerts', () => {
      expect(
        filterRecipients({
          eventType: 'recurring_bill_created',
          actorUserId: 'u1',
          candidateUserIds: ['u1'],
          preferencesByUser: { u1: { subscriptions_enabled: true } },
        })
      ).toEqual(['u1'])

      expect(
        filterRecipients({
          eventType: 'budget_alert',
          actorUserId: 'u1',
          candidateUserIds: ['u1'],
          isPersonalScope: true,
          mutedByUser: { u1: true },
          preferencesByUser: { u1: { budget_alerts_enabled: true } },
        })
      ).toEqual(['u1'])

      expect(
        filterRecipients({
          eventType: 'test_push',
          actorUserId: 'u1',
          candidateUserIds: ['u1', 'u2'],
        })
      ).toEqual(['u1', 'u2'])

      expect(
        filterRecipients({
          eventType: 'payment_recorded',
          actorUserId: 'u1',
          candidateUserIds: ['u1', 'u2', 'u3'],
          preferencesByUser: { u3: { payments_enabled: false } },
        })
      ).toEqual(['u2'])

      expect(
        filterRecipients({
          eventType: 'budget_alert',
          actorUserId: 'u1',
          candidateUserIds: ['u1', 'u2', 'u3'],
          isPersonalScope: false,
          preferencesByUser: { u3: { budget_alerts_enabled: false } },
        })
      ).toEqual(['u2'])

      expect(filterRecipients({ eventType: 'bill_created', actorUserId: 'u1', candidateUserIds: [] })).toEqual([])
      expect(filterRecipients({ eventType: 'bill_created', actorUserId: 'u1', candidateUserIds: ['u1'] })).toEqual([])
    })
  })

  describe('outbox dispatch, retries, TTL, and budget alerts', () => {
    function makeDispatchSupabase({ tables = {}, rpcResults = {} } = {}) {
      const inserts = []
      const updates = []
      const deletes = []
      const from = (table) => {
        const filters = []
        let action = 'select'
        let payload = null
        const chain = {
          select: () => chain,
          eq: (col, val) => {
            filters.push({ op: 'eq', col, val })
            return chain
          },
          in: (col, vals) => {
            filters.push({ op: 'in', col, vals })
            return chain
          },
          insert: (row) => {
            action = 'insert'
            payload = row
            inserts.push({ table, row })
            return Promise.resolve({ data: row, error: null })
          },
          update: (patch) => {
            action = 'update'
            payload = patch
            return {
              eq: (col, val) => {
                updates.push({ table, patch, where: { col, val } })
                return Promise.resolve({ data: null, error: null })
              },
            }
          },
          delete: () => ({
            eq: (col, val) => {
              deletes.push({ table, where: { col, val } })
              return Promise.resolve({ data: null, error: null })
            },
          }),
          maybeSingle: () => {
            const rows = (tables[table] || []).filter((r) =>
              filters.every((f) => (f.op === 'eq' ? r[f.col] === f.val : f.vals.includes(r[f.col])))
            )
            return Promise.resolve({ data: rows[0] || null, error: null })
          },
          then: (resolve) => {
            if (action !== 'select') return Promise.resolve({ data: payload, error: null }).then(resolve)
            const rows = (tables[table] || []).filter((r) =>
              filters.every((f) => (f.op === 'eq' ? r[f.col] === f.val : f.vals.includes(r[f.col])))
            )
            return Promise.resolve({ data: rows, error: null }).then(resolve)
          },
        }
        return chain
      }
      return {
        inserts,
        updates,
        deletes,
        from,
        rpc: vi.fn((name) => Promise.resolve({ data: rpcResults[name] ?? [], error: null })),
      }
    }

    it('splits a per-recipient retry row on partial transient failure without retrying already-succeeded users', async () => {
      const supabase = makeDispatchSupabase({
        tables: {
          bills: [{ id: 'b1', group_id: 'g1', title: 'Dinner', paid_by: 'mA', created_by: 'uA', recurring_bill_id: null }],
          groups: [{ id: 'g1', name: 'Trip', currency_code: 'EUR', is_personal: false }],
          items: [{ id: 'i1', bill_id: 'b1', total_price: 30 }],
          bill_payers: [],
          item_shares: [
            { item_id: 'i1', member_id: 'mA', shares: 1 },
            { item_id: 'i1', member_id: 'mB', shares: 1 },
            { item_id: 'i1', member_id: 'mC', shares: 1 },
          ],
          group_members: [
            { id: 'mA', group_id: 'g1', user_id: 'uA', display_name: 'Alice', active: true },
            { id: 'mB', group_id: 'g1', user_id: 'uB', display_name: 'Bob', active: true },
            { id: 'mC', group_id: 'g1', user_id: 'uC', display_name: 'Cara', active: true },
          ],
          profiles: [
            { id: 'uA', display_name: 'Alice', time_zone: 'Europe/Rome' },
            { id: 'uB', display_name: 'Bob', time_zone: 'Europe/Rome' },
            { id: 'uC', display_name: 'Cara', time_zone: 'Europe/Rome' },
          ],
          notification_preferences: [],
          group_notification_settings: [],
          push_subscriptions: [
            { id: 'sub-b1', user_id: 'uB', endpoint: 'https://push.test/b1', p256dh: 'k', auth: 'a' },
            { id: 'sub-c1', user_id: 'uC', endpoint: 'https://push.test/c1', p256dh: 'k', auth: 'a' },
          ],
        },
      })

      const pushed = []
      const appServer = {
        subscribe: ({ endpoint }) => ({
          pushTextMessage: async (msg, opts) => {
            pushed.push({ endpoint, msg, opts })
            if (endpoint === 'https://push.test/c1') {
              const err = new Error('Service Unavailable')
              err.statusCode = 503
              throw err
            }
          },
        }),
      }

      const row = {
        id: 'outbox-1',
        event_type: 'bill_created',
        group_id: 'g1',
        actor_user_id: 'uA',
        target_user_id: null,
        entity_id: 'b1',
        payload_meta: {},
        attempts: 0,
      }

      const result = await drainOutboxRows(supabase, appServer, [row], {
        now: () => new Date('2026-12-21T12:00:00Z'),
      })

      expect(result).toEqual({ processed: 1, sent: 1 })
      // Explicit TTL 86400s passed on every push call
      expect(pushed).toHaveLength(2)
      expect(pushed[0].opts).toEqual({ ttl: PUSH_TTL_SECONDS })
      // Original multi-recipient row is marked processed (never retried as a whole!)
      const parentUpdate = supabase.updates.find((u) => u.table === 'push_outbox' && u.where.val === 'outbox-1')
      expect(parentUpdate.patch.processed_at).toBeTruthy()
      // Only failed recipient Cara (uC) gets a per-recipient retry row
      const retryInserts = supabase.inserts.filter((i) => i.table === 'push_outbox')
      expect(retryInserts).toHaveLength(1)
      expect(retryInserts[0].row).toMatchObject({
        event_type: 'bill_created',
        target_user_id: 'uC',
        entity_id: 'b1',
        attempts: 1,
        payload_meta: { retry_subscription_ids: ['sub-c1'] },
      })
    })

    describe('while people pick their own items', () => {
      // Alice and Bob on a bill of a group, Bob's phone asleep from 22 to 8.
      async function send(event_type, { pickers, total = 30, active = true, at = '2026-12-21T12:00:00Z', target_user_id = null, actor_user_id = null }) {
        const supabase = makeDispatchSupabase({
          tables: {
            bills: [{ id: 'b1', group_id: 'g1', title: 'Dinner', paid_by: 'mA', created_by: 'uA', recurring_bill_id: null }],
            groups: [{ id: 'g1', name: 'Trip', currency_code: 'EUR', is_personal: false }],
            items: [{ id: 'i1', bill_id: 'b1', total_price: total }],
            bill_pickers: pickers.map((p) => ({ bill_id: 'b1', unsigned: false, done_at: null, ...p })),
            group_members: [
              { id: 'mA', group_id: 'g1', user_id: 'uA', display_name: 'Alice', active: true },
              { id: 'mB', group_id: 'g1', user_id: 'uB', display_name: 'Bob', active },
            ],
            profiles: [{ id: 'uB', display_name: 'Bob', time_zone: 'Europe/Rome' }],
            notification_preferences: [{ user_id: 'uB', quiet_hours_enabled: true, quiet_hours_start: '22:00', quiet_hours_end: '08:00' }],
            push_subscriptions: ['A', 'B'].map((x) => ({ id: `sub-${x}`, user_id: `u${x}`, endpoint: x, p256dh: 'k', auth: 'a' })),
          },
        })
        const pushed = []
        const appServer = { subscribe: ({ endpoint }) => ({ pushTextMessage: async () => pushed.push(endpoint) }) }
        const row = { id: 'o1', event_type, group_id: 'g1', actor_user_id, target_user_id, entity_id: 'b1', payload_meta: {}, attempts: 0 }
        await drainOutboxRows(supabase, appServer, [row], { now: () => new Date(at) })
        const [{ patch }] = supabase.updates.filter((u) => u.table === 'push_outbox')
        return { pushed, patch, inserts: supabase.inserts }
      }
      const done = '2026-12-21T11:59:00Z'

      it('says all have picked only if that is still so', async () => {
        const all = [{ member_id: 'mA', done_at: done }, { member_id: 'mB', done_at: done }]
        const one = [{ member_id: 'mA', done_at: done }, { member_id: 'mB' }]
        expect((await send('everybody_picked', { pickers: all, actor_user_id: 'uB' })).pushed).toEqual(['A'])
        expect((await send('everybody_picked', { pickers: one })).pushed).toEqual([])
        // Nobody waits for somebody who left.
        expect((await send('everybody_picked', { pickers: one, active: false })).pushed).toEqual(['A'])
      })

      it('says somebody picked as you only while it is unsigned, whatever the bill comes to', async () => {
        const bob = (unsigned) => ({ pickers: [{ member_id: 'mA', unsigned: true }, { member_id: 'mB', unsigned }], target_user_id: 'uB' })
        expect((await send('picked_as_you', bob(true))).pushed).toEqual(['B'])
        expect((await send('picked_as_you', { ...bob(true), total: 0 })).pushed).toEqual(['B'])
        expect((await send('picked_as_you', bob(false))).pushed).toEqual([])
      })

      it('keeps that for after the quiet hours, in the same row', async () => {
        const { pushed, patch, inserts } = await send('picked_as_you', { pickers: [{ member_id: 'mB', unsigned: true }], target_user_id: 'uB', at: '2026-12-21T22:00:00Z' })
        expect(pushed).toEqual([])
        expect(inserts).toEqual([])
        expect(patch).toEqual({ locked_at: null, deliver_after: '2026-12-22T07:00:00.000Z' })
      })
    })

    it('excludes actor from group budget alerts, keeps personal alerts, and persists precomputed_alert retry on transient error', async () => {
      const supabase = makeDispatchSupabase({
        rpcResults: {
          evaluate_group_budget_alerts: [
            {
              scope: 'group',
              group_id: 'g1',
              group_name: 'Trip',
              currency_code: 'EUR',
              target_user_id: 'uA',
              category_key: 'cat-1',
              category_name: 'Groceries',
              spent_amount: 120,
              limit_amount: 100,
              threshold_pct: 100,
              actual_pct: 120,
            },
            {
              scope: 'group',
              group_id: 'g1',
              group_name: 'Trip',
              currency_code: 'EUR',
              target_user_id: 'uB',
              category_key: 'cat-1',
              category_name: 'Groceries',
              spent_amount: 120,
              limit_amount: 100,
              threshold_pct: 100,
              actual_pct: 120,
            },
            {
              scope: 'personal',
              group_id: 'g1',
              group_name: 'Trip',
              currency_code: 'EUR',
              target_user_id: 'uA',
              category_key: 'groceries',
              category_name: 'Groceries',
              spent_amount: 90,
              limit_amount: 100,
              threshold_pct: 80,
              actual_pct: 90,
            },
          ],
        },
        tables: {
          notification_preferences: [],
          profiles: [
            { id: 'uA', display_name: 'Alice', time_zone: 'Europe/Rome' },
            { id: 'uB', display_name: 'Bob', time_zone: 'Europe/Rome' },
          ],
          group_notification_settings: [],
          push_subscriptions: [
            { id: 'sub-a1', user_id: 'uA', endpoint: 'https://push.test/a1', p256dh: 'k', auth: 'a' },
            { id: 'sub-b1', user_id: 'uB', endpoint: 'https://push.test/b1', p256dh: 'k', auth: 'a' },
          ],
        },
      })

      const deliveredTo = []
      const appServer = {
        subscribe: ({ endpoint }) => ({
          pushTextMessage: async (msg, opts) => {
            deliveredTo.push({ endpoint, payload: JSON.parse(msg), opts })
            if (endpoint === 'https://push.test/b1') {
              const err = new Error('Too Many Requests')
              err.statusCode = 429
              throw err
            }
          },
        }),
      }

      const res = await processBudgetAlertsForGroup(
        supabase,
        appServer,
        { id: 'budget-row-1', event_type: 'budget_alert', group_id: 'g1', actor_user_id: 'uA' },
        { now: new Date('2026-12-21T12:00:00Z') }
      )

      // uA received ONLY their personal budget alert (excluded from group budget alert as actor!)
      const alicePushes = deliveredTo.filter((d) => d.endpoint === 'https://push.test/a1')
      expect(alicePushes).toHaveLength(1)
      expect(alicePushes[0].payload.body).toBe('Personal monthly budget update')
      expect(alicePushes[0].opts).toEqual({ ttl: PUSH_TTL_SECONDS })

      // uB's group budget alert failed with 429 -> saved as a per-recipient precomputed_alert retry row so it is never lost
      const retryInserts = supabase.inserts.filter((i) => i.table === 'push_outbox')
      expect(retryInserts).toHaveLength(1)
      expect(retryInserts[0].row).toMatchObject({
        event_type: 'budget_alert',
        target_user_id: 'uB',
        attempts: 1,
        payload_meta: {
          precomputed_alert: expect.objectContaining({ scope: 'group', target_user_id: 'uB', threshold_pct: 100 }),
          retry_subscription_ids: ['sub-b1'],
        },
      })
      expect(res.sent).toBe(1)
      expect(res.transientError).toBeNull()
    })
  })
})
