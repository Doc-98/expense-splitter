import { afterEach, describe, it, expect, vi } from 'vitest'
import { deviceTimeZone, fetchGroupStats, fetchAccountStats } from './statsApi'

function fakeSupabase(responses) {
  const rpc = vi.fn(async () => responses.shift())
  return { rpc }
}

describe('deviceTimeZone', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const mockZone = (timeZone) =>
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function MockDateTimeFormat() {
      return { resolvedOptions: () => ({ timeZone }) }
    })

  it('returns the IANA zone the device reports', () => {
    mockZone('Europe/Rome')
    expect(deviceTimeZone()).toBe('Europe/Rome')
  })

  it('falls back to UTC when the zone is empty or undefined', () => {
    mockZone('')
    expect(deviceTimeZone()).toBe('UTC')
    mockZone(undefined)
    expect(deviceTimeZone()).toBe('UTC')
  })

  it('falls back to UTC when Intl.DateTimeFormat throws', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('Intl unavailable')
    })
    expect(deviceTimeZone()).toBe('UTC')
  })
})

describe('statsApi', () => {
  it('passes the zone through and returns the payload', async () => {
    const supabase = fakeSupabase([{ data: { version: 1 }, error: null }])
    await expect(fetchGroupStats(supabase, 'g1', 'Europe/Rome')).resolves.toEqual({ version: 1 })
    expect(supabase.rpc).toHaveBeenCalledWith('get_group_stats', { target_group_id: 'g1', time_zone: 'Europe/Rome' })
  })

  it('returns null when the group payload is null', async () => {
    const supabase = fakeSupabase([{ data: null, error: null }])
    await expect(fetchGroupStats(supabase, 'g1', 'UTC')).resolves.toBeNull()
  })

  it('retries in UTC when Postgres does not know the zone', async () => {
    const supabase = fakeSupabase([
      { data: null, error: { code: '22023', message: 'Unknown time zone' } },
      { data: { version: 1, time_zone: 'UTC' }, error: null },
    ])
    await expect(fetchAccountStats(supabase, 'Etc/Unknown')).resolves.toEqual({ version: 1, time_zone: 'UTC' })
    expect(supabase.rpc).toHaveBeenLastCalledWith('get_account_stats', { time_zone: 'UTC' })
  })

  it('throws other errors without retrying', async () => {
    const supabase = fakeSupabase([{ data: null, error: { code: '42501', message: 'Not authenticated' } }])
    await expect(fetchAccountStats(supabase, 'Europe/Rome')).rejects.toMatchObject({ code: '42501' })
    expect(supabase.rpc).toHaveBeenCalledTimes(1)
  })

  it('retries a group payload in UTC once, with the same group id', async () => {
    const supabase = fakeSupabase([
      { data: null, error: { code: '22023', message: 'Unknown time zone' } },
      { data: { version: 1, time_zone: 'UTC' }, error: null },
    ])
    await expect(fetchGroupStats(supabase, 'g1', 'Mars/Olympus')).resolves.toEqual({ version: 1, time_zone: 'UTC' })
    expect(supabase.rpc).toHaveBeenCalledTimes(2)
    expect(supabase.rpc).toHaveBeenLastCalledWith('get_group_stats', { target_group_id: 'g1', time_zone: 'UTC' })
  })

  it('does not retry when the zone is already UTC, and does not loop when the UTC retry fails too', async () => {
    const err = { code: '22023', message: 'invalid parameter' }
    const utc = { rpc: vi.fn().mockResolvedValue({ data: null, error: err }) }
    await expect(fetchGroupStats(utc, 'g1', 'UTC')).rejects.toEqual(err)
    expect(utc.rpc).toHaveBeenCalledTimes(1)
    await expect(fetchAccountStats(utc, 'UTC')).rejects.toEqual(err)
    expect(utc.rpc).toHaveBeenCalledTimes(2)

    const failing = { rpc: vi.fn().mockResolvedValue({ data: null, error: err }) }
    await expect(fetchGroupStats(failing, 'g1', 'Mars/Olympus')).rejects.toEqual(err)
    expect(failing.rpc).toHaveBeenCalledTimes(2)
    await expect(fetchAccountStats(failing, 'Mars/Olympus')).rejects.toEqual(err)
    expect(failing.rpc).toHaveBeenCalledTimes(4)
  })

  it('does not retry a group payload on a network error', async () => {
    const netErr = { message: 'Failed to fetch' }
    const supabase = fakeSupabase([{ data: null, error: netErr }])
    await expect(fetchGroupStats(supabase, 'g1', 'Europe/Rome')).rejects.toEqual(netErr)
    expect(supabase.rpc).toHaveBeenCalledTimes(1)
  })
})
