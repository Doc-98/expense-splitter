// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COMMON_TIME_ZONES, detectDeviceTimeZone, isValidTimeZone, syncUserTimeZone, timeZoneOptions } from './timeZone'

function mockIntlZone(tz) {
  vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => ({ resolvedOptions: () => ({ timeZone: tz }) }))
}

function makeSupabase(profileTz) {
  const rpc = vi.fn().mockResolvedValue({ data: null, error: null })
  const single = vi.fn().mockResolvedValue({ data: { time_zone: profileTz }, error: null })
  const eq = vi.fn().mockReturnValue({ single })
  const select = vi.fn().mockReturnValue({ eq })
  const from = vi.fn().mockReturnValue({ select })
  return { client: { from, rpc }, from, rpc }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('timeZone helpers', () => {
  it('detects the device time zone and returns null when missing or throwing', () => {
    mockIntlZone('Pacific/Auckland')
    expect(detectDeviceTimeZone()).toBe('Pacific/Auckland')

    mockIntlZone(undefined)
    expect(detectDeviceTimeZone()).toBeNull()

    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('boom')
    })
    expect(detectDeviceTimeZone()).toBeNull()
  })

  it('validates IANA time zone names', () => {
    expect(isValidTimeZone('Asia/Tokyo')).toBe(true)
    expect(isValidTimeZone('UTC')).toBe(true)
    expect(isValidTimeZone('Not/AZone')).toBe(false)
    expect(isValidTimeZone('')).toBe(false)
    expect(isValidTimeZone(null)).toBe(false)
  })

  it('includes unlisted saved/detected time zones without duplicating common ones', () => {
    const opts = timeZoneOptions('Europe/Rome', 'Asia/Kathmandu', '', null)
    expect(opts[0]).toBe('Asia/Kathmandu')
    expect(opts.filter((z) => z === 'Europe/Rome')).toHaveLength(1)
    expect(opts.length).toBe(COMMON_TIME_ZONES.length + 1)
  })

  it('auto-populates profiles.time_zone with only_if_null when null and skips when already set', async () => {
    mockIntlZone('Asia/Tokyo')
    const rpc = vi.fn().mockResolvedValue({ data: 'Asia/Tokyo', error: null })
    await expect(syncUserTimeZone({ rpc }, 'user-1', 'America/New_York')).resolves.toBeNull()
    expect(rpc).not.toHaveBeenCalled()

    await expect(syncUserTimeZone({ rpc }, 'user-1', null)).resolves.toBe('Asia/Tokyo')
    expect(rpc).toHaveBeenCalledWith('set_profile_time_zone', { tz: 'Asia/Tokyo', only_if_null: true })
  })

  it('checks the profile when existingTimeZone is omitted and skips invalid, missing, or anonymous syncs', async () => {
    mockIntlZone('Asia/Tokyo')
    const alreadySet = makeSupabase('America/Los_Angeles')
    await expect(syncUserTimeZone(alreadySet.client, 'user-1')).resolves.toBeNull()
    expect(alreadySet.rpc).not.toHaveBeenCalled()

    const empty = makeSupabase(null)
    await syncUserTimeZone(empty.client, 'user-1')
    expect(empty.rpc).toHaveBeenCalledWith('set_profile_time_zone', { tz: 'Asia/Tokyo', only_if_null: true })

    await expect(syncUserTimeZone(empty.client, null)).resolves.toBeNull()

    mockIntlZone(undefined)
    const missing = makeSupabase(null)
    await expect(syncUserTimeZone(missing.client, 'user-1')).resolves.toBeNull()
    expect(missing.rpc).not.toHaveBeenCalled()

    mockIntlZone('Not/AZone')
    const invalid = makeSupabase(null)
    await expect(syncUserTimeZone(invalid.client, 'user-1')).resolves.toBeNull()
    expect(invalid.rpc).not.toHaveBeenCalled()
  })

  it('swallows RPC errors cleanly during background time zone sync', async () => {
    mockIntlZone('Europe/Rome')
    const rpc = vi.fn().mockRejectedValue(new Error('offline'))
    await expect(syncUserTimeZone({ rpc }, 'user-1', null)).resolves.toBeNull()
  })
})
