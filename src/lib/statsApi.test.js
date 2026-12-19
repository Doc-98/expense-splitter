import { describe, it, expect, vi } from 'vitest'
import { fetchGroupStats, fetchAccountStats } from './statsApi'

function fakeSupabase(responses) {
  const rpc = vi.fn(async () => responses.shift())
  return { rpc }
}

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
})
