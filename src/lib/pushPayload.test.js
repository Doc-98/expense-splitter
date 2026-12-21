import { describe, it, expect } from 'vitest'
import {
  isInQuietHours,
  nextQuietHoursEnd,
  formatCurrencyAmount,
  buildNotificationPayload,
  filterRecipients,
} from '../../supabase/functions/send-push/payload.js'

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

    it('handles same-day quiet hours, equal start/end, and invalid time zone fallback', () => {
      expect(isInQuietHours(new Date('2026-01-15T12:30:00Z'), 'Europe/Rome', '13:00', '15:00')).toBe(true)
      expect(isInQuietHours(new Date('2026-01-15T14:00:00Z'), 'Europe/Rome', '13:00', '15:00')).toBe(false)
      expect(isInQuietHours(new Date('2026-01-15T21:30:00Z'), 'Europe/Rome', '22:00', '22:00')).toBe(false)
      expect(isInQuietHours(new Date('2026-01-15T21:30:00Z'), 'Not/AZone', '22:00', '08:00')).toBe(true)
    })

    it('computes exact nextQuietHoursEnd across midnight and DST transitions', () => {
      // 2026-01-15 22:30 Rome -> 2026-01-16 08:00 Rome (07:00Z)
      const winterEnd = nextQuietHoursEnd(new Date('2026-01-15T21:30:00Z'), 'Europe/Rome', '22:00', '08:00')
      expect(winterEnd.toISOString()).toBe('2026-01-16T07:00:00.000Z')

      // Europe/Rome DST spring forward on 2026-03-29 (02:00 -> 03:00, UTC+1 -> UTC+2)
      // 2026-03-28 23:00 Rome (22:00Z) -> 2026-03-29 08:00 Rome (06:00Z!)
      const dstEnd = nextQuietHoursEnd(new Date('2026-03-28T22:00:00Z'), 'Europe/Rome', '22:00', '08:00')
      expect(dstEnd.toISOString()).toBe('2026-03-29T06:00:00.000Z')
    })
  })

  describe('formatCurrencyAmount', () => {
    it('formats amounts in the group currency code', () => {
      expect(formatCurrencyAmount(42.5, 'EUR')).toBe('€42.50')
      expect(formatCurrencyAmount(1200, 'JPY')).toBe('¥1200.00')
      expect(formatCurrencyAmount(19.99, 'USD')).toBe('$19.99')
      expect(formatCurrencyAmount(15, 'CHF')).toBe('CHF 15.00')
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
      expect(bill.body).toBe('Marta added Ramen (¥3000.00 — your share ¥1500.00)')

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
    })
  })
})
