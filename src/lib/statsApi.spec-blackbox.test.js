import { afterEach, describe, expect, it, vi } from 'vitest'
import { deviceTimeZone, fetchGroupStats, fetchAccountStats } from './statsApi'

describe('deviceTimeZone', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns the IANA time zone reported by Intl.DateTimeFormat', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function MockDateTimeFormat() {
      return { resolvedOptions: () => ({ timeZone: 'Europe/Rome' }) }
    })
    expect(deviceTimeZone()).toBe('Europe/Rome')
  })

  it('falls back to UTC when resolvedOptions().timeZone is empty or undefined', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function MockDateTimeFormat() {
      return { resolvedOptions: () => ({ timeZone: '' }) }
    })
    expect(deviceTimeZone()).toBe('UTC')

    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function MockDateTimeFormat() {
      return { resolvedOptions: () => ({ timeZone: undefined }) }
    })
    expect(deviceTimeZone()).toBe('UTC')
  })

  it('falls back to UTC when Intl.DateTimeFormat throws', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('Intl unavailable')
    })
    expect(deviceTimeZone()).toBe('UTC')
  })
})

describe('fetchGroupStats', () => {
  it('calls get_group_stats RPC with target_group_id and time_zone and returns payload', async () => {
    const payload = { version: 1, time_zone: 'Europe/Rome', days: [] }
    const supabase = { rpc: vi.fn().mockResolvedValue({ data: payload, error: null }) }

    const result = await fetchGroupStats(supabase, 'group-123', 'Europe/Rome')

    expect(supabase.rpc).toHaveBeenCalledTimes(1)
    expect(supabase.rpc).toHaveBeenCalledWith('get_group_stats', {
      target_group_id: 'group-123',
      time_zone: 'Europe/Rome',
    })
    expect(result).toEqual(payload)
  })

  it('returns null when the RPC returns null (not a member / missing group)', async () => {
    const supabase = { rpc: vi.fn().mockResolvedValue({ data: null, error: null }) }

    const result = await fetchGroupStats(supabase, 'group-gone', 'UTC')

    expect(result).toBeNull()
  })

  it('retries once with UTC on SQLSTATE 22023 for a non-UTC time zone (Behaviour change #9)', async () => {
    const utcPayload = { version: 1, time_zone: 'UTC', days: [] }
    const supabase = {
      rpc: vi
        .fn()
        .mockResolvedValueOnce({
          data: null,
          error: { code: '22023', message: 'time zone "Mars/Olympus" not recognized' },
        })
        .mockResolvedValueOnce({ data: utcPayload, error: null }),
    }

    const result = await fetchGroupStats(supabase, 'group-123', 'Mars/Olympus')

    expect(result).toEqual(utcPayload)
    expect(supabase.rpc).toHaveBeenCalledTimes(2)
    expect(supabase.rpc).toHaveBeenNthCalledWith(1, 'get_group_stats', {
      target_group_id: 'group-123',
      time_zone: 'Mars/Olympus',
    })
    expect(supabase.rpc).toHaveBeenNthCalledWith(2, 'get_group_stats', {
      target_group_id: 'group-123',
      time_zone: 'UTC',
    })
  })

  it('throws without retrying when time_zone is already UTC and fails with 22023', async () => {
    const err = { code: '22023', message: 'invalid parameter' }
    const supabase = { rpc: vi.fn().mockResolvedValue({ data: null, error: err }) }

    await expect(fetchGroupStats(supabase, 'group-123', 'UTC')).rejects.toEqual(err)
    expect(supabase.rpc).toHaveBeenCalledTimes(1)
  })

  it('throws without looping if the UTC retry also fails with 22023', async () => {
    const err = { code: '22023', message: 'still failing' }
    const supabase = { rpc: vi.fn().mockResolvedValue({ data: null, error: err }) }

    await expect(fetchGroupStats(supabase, 'group-123', 'Mars/Olympus')).rejects.toEqual(err)
    expect(supabase.rpc).toHaveBeenCalledTimes(2)
  })

  it('does not retry on non-22023 errors (e.g. 42501 or generic error)', async () => {
    const authErr = { code: '42501', message: 'permission denied' }
    const supabase = { rpc: vi.fn().mockResolvedValue({ data: null, error: authErr }) }

    await expect(fetchGroupStats(supabase, 'group-123', 'Europe/Rome')).rejects.toEqual(authErr)
    expect(supabase.rpc).toHaveBeenCalledTimes(1)

    const netErr = { message: 'Failed to fetch' }
    const supabase2 = { rpc: vi.fn().mockResolvedValue({ data: null, error: netErr }) }
    await expect(fetchGroupStats(supabase2, 'group-123', 'Europe/Rome')).rejects.toEqual(netErr)
    expect(supabase2.rpc).toHaveBeenCalledTimes(1)
  })
})

describe('fetchAccountStats', () => {
  it('calls get_account_stats RPC with time_zone and returns payload', async () => {
    const payload = { version: 1, time_zone: 'America/Los_Angeles', groups: [], categories: [], days: [], departed: [] }
    const supabase = { rpc: vi.fn().mockResolvedValue({ data: payload, error: null }) }

    const result = await fetchAccountStats(supabase, 'America/Los_Angeles')

    expect(supabase.rpc).toHaveBeenCalledTimes(1)
    expect(supabase.rpc).toHaveBeenCalledWith('get_account_stats', {
      time_zone: 'America/Los_Angeles',
    })
    expect(result).toEqual(payload)
  })

  it('retries once with UTC on SQLSTATE 22023 for a non-UTC time zone (Behaviour change #9)', async () => {
    const utcPayload = { version: 1, time_zone: 'UTC', groups: [], categories: [], days: [], departed: [] }
    const supabase = {
      rpc: vi
        .fn()
        .mockResolvedValueOnce({
          data: null,
          error: { code: '22023', message: 'time zone "Mars/Olympus" not recognized' },
        })
        .mockResolvedValueOnce({ data: utcPayload, error: null }),
    }

    const result = await fetchAccountStats(supabase, 'Mars/Olympus')

    expect(result).toEqual(utcPayload)
    expect(supabase.rpc).toHaveBeenCalledTimes(2)
    expect(supabase.rpc).toHaveBeenNthCalledWith(1, 'get_account_stats', {
      time_zone: 'Mars/Olympus',
    })
    expect(supabase.rpc).toHaveBeenNthCalledWith(2, 'get_account_stats', {
      time_zone: 'UTC',
    })
  })

  it('throws without retrying when time_zone is already UTC and fails with 22023', async () => {
    const err = { code: '22023', message: 'invalid parameter' }
    const supabase = { rpc: vi.fn().mockResolvedValue({ data: null, error: err }) }

    await expect(fetchAccountStats(supabase, 'UTC')).rejects.toEqual(err)
    expect(supabase.rpc).toHaveBeenCalledTimes(1)
  })

  it('throws without looping if the UTC retry also fails', async () => {
    const err = { code: '22023', message: 'still failing' }
    const supabase = { rpc: vi.fn().mockResolvedValue({ data: null, error: err }) }

    await expect(fetchAccountStats(supabase, 'Mars/Olympus')).rejects.toEqual(err)
    expect(supabase.rpc).toHaveBeenCalledTimes(2)
  })

  it('does not retry on non-22023 errors', async () => {
    const authErr = { code: '42501', message: 'not authenticated' }
    const supabase = { rpc: vi.fn().mockResolvedValue({ data: null, error: authErr }) }

    await expect(fetchAccountStats(supabase, 'Europe/Rome')).rejects.toEqual(authErr)
    expect(supabase.rpc).toHaveBeenCalledTimes(1)
  })
})
