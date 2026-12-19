// Thin wrappers over the two stats RPCs (supabase/migrations/*_stats_rpcs.sql).
// Both return per-day aggregates in integer cents, bucketed in the given
// IANA time zone; src/lib/statsPayload.js turns them into page figures.

// The device's IANA zone, 'UTC' when the browser can't say.
export function deviceTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

// Postgres raises 22023 for a zone its tzdata doesn't know (a browser can
// report a newer or renamed IANA name). Rather than take the whole page
// down, ask again in UTC: days near midnight may then land a day off, but
// every total is still right.
async function callWithZoneFallback(supabase, fn, args, timeZone) {
  let { data, error } = await supabase.rpc(fn, { ...args, time_zone: timeZone })
  if (error?.code === '22023' && timeZone !== 'UTC') {
    ;({ data, error } = await supabase.rpc(fn, { ...args, time_zone: 'UTC' }))
  }
  if (error) throw error
  return data
}

// null when the group doesn't exist or the caller isn't an active member.
export async function fetchGroupStats(supabase, groupId, timeZone) {
  const data = await callWithZoneFallback(supabase, 'get_group_stats', { target_group_id: groupId }, timeZone)
  return data ?? null
}

export async function fetchAccountStats(supabase, timeZone) {
  return callWithZoneFallback(supabase, 'get_account_stats', {}, timeZone)
}
