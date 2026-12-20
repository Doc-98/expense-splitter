// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { COMMON_TIME_ZONES, detectDeviceTimeZone, syncUserTimeZone, timeZoneOptions } from './timeZone'

describe('timeZone helpers', () => {
  it('detects a non-empty device time zone', () => {
    const tz = detectDeviceTimeZone()
    expect(typeof tz).toBe('string')
    expect(tz.length).toBeGreaterThan(0)
  })

  it('includes unlisted saved/detected time zones without duplicating common ones', () => {
    const opts = timeZoneOptions('Europe/Rome', 'Asia/Kathmandu', '', null)
    expect(opts[0]).toBe('Asia/Kathmandu')
    expect(opts.filter((z) => z === 'Europe/Rome')).toHaveLength(1)
    expect(opts.length).toBe(COMMON_TIME_ZONES.length + 1)
  })

  it('auto-populates profiles.time_zone when null and skips when already set', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 'Europe/Rome', error: null })
    await expect(syncUserTimeZone({ rpc }, 'user-1', 'America/New_York')).resolves.toBeNull()
    expect(rpc).not.toHaveBeenCalled()

    await expect(syncUserTimeZone({ rpc }, 'user-1', null)).resolves.toBe('Europe/Rome')
    expect(rpc).toHaveBeenCalledWith('set_profile_time_zone', { tz: detectDeviceTimeZone() })
  })

  it('swallows RPC errors cleanly during background time zone sync', async () => {
    const rpc = vi.fn().mockRejectedValue(new Error('offline'))
    await expect(syncUserTimeZone({ rpc }, 'user-1', null)).resolves.toBeNull()
  })
})
