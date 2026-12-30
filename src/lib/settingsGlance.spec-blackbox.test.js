import { describe, expect, it } from 'vitest'
import { describeNotifications } from './settingsGlance'

const ALL_ON = {
  bills_enabled: true,
  payments_enabled: true,
  subscriptions_enabled: true,
  budget_alerts_enabled: true,
  quiet_hours_enabled: false,
  quiet_hours_start: '22:00',
  quiet_hours_end: '07:00',
}

describe('describeNotifications', () => {
  it('describes what the section is for when glance is null', () => {
    expect(describeNotifications(null)).toBe('What Spesa tells you about')
  })

  it('says Off on this device when notifications are off here', () => {
    expect(describeNotifications({ isOn: false, preferences: ALL_ON })).toBe('Off on this device')
    expect(
      describeNotifications({
        isOn: false,
        preferences: { ...ALL_ON, quiet_hours_enabled: true, quiet_hours_start: '22:00', quiet_hours_end: '07:00' },
      }),
    ).toBe('Off on this device')
    expect(describeNotifications({ isOn: false, preferences: null })).toBe('Off on this device')
  })

  it('says All on when every kind is enabled', () => {
    expect(describeNotifications({ isOn: true, preferences: ALL_ON })).toBe('All on')
  })

  it('says how many of the 4 kinds are on', () => {
    expect(
      describeNotifications({
        isOn: true,
        preferences: { ...ALL_ON, budget_alerts_enabled: false },
      }),
    ).toBe('3 of 4 on')
  })

  it('appends quiet hours when quiet hours are enabled', () => {
    expect(
      describeNotifications({
        isOn: true,
        preferences: {
          ...ALL_ON,
          quiet_hours_enabled: true,
          quiet_hours_start: '22:00',
          quiet_hours_end: '07:00',
        },
      }),
    ).toBe('All on, quiet 22:00 to 07:00')

    expect(
      describeNotifications({
        isOn: true,
        preferences: {
          ...ALL_ON,
          payments_enabled: false,
          quiet_hours_enabled: true,
          quiet_hours_start: '22:00',
          quiet_hours_end: '07:00',
        },
      }),
    ).toBe('3 of 4 on, quiet 22:00 to 07:00')
  })
})
