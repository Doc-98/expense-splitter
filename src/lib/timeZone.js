// Device time-zone detection & curated IANA list for Settings -> Profile.
// Dates and times displayed in the app always follow the viewer's device clock;
// profiles.time_zone specifically tells the server which calendar day a user's
// scheduled subscriptions generate on.

export const FALLBACK_TIME_ZONE = 'Europe/Rome'

export const COMMON_TIME_ZONES = [
  'UTC',
  'Pacific/Honolulu',
  'America/Anchorage',
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'America/Toronto',
  'America/Sao_Paulo',
  'America/Argentina/Buenos_Aires',
  'Europe/London',
  'Europe/Dublin',
  'Europe/Lisbon',
  'Europe/Madrid',
  'Europe/Paris',
  'Europe/Rome',
  'Europe/Berlin',
  'Europe/Amsterdam',
  'Europe/Zurich',
  'Europe/Vienna',
  'Europe/Prague',
  'Europe/Warsaw',
  'Europe/Stockholm',
  'Europe/Athens',
  'Europe/Helsinki',
  'Europe/Istanbul',
  'Africa/Johannesburg',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Bangkok',
  'Asia/Singapore',
  'Asia/Hong_Kong',
  'Asia/Shanghai',
  'Asia/Seoul',
  'Asia/Tokyo',
  'Australia/Perth',
  'Australia/Sydney',
  'Pacific/Auckland',
]

const NativeDateTimeFormat = Intl.DateTimeFormat

export function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz.trim()) return false
  try {
    new NativeDateTimeFormat('en-US', { timeZone: tz.trim() })
    return true
  } catch {
    return false
  }
}

export function detectDeviceTimeZone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return typeof tz === 'string' && tz.trim().length > 0 ? tz.trim() : null
  } catch {
    return null
  }
}

export function timeZoneOptions(...extras) {
  const seen = new Set(COMMON_TIME_ZONES)
  const extra = []
  for (const tz of extras) {
    if (typeof tz === 'string' && tz.trim() && !seen.has(tz.trim())) {
      seen.add(tz.trim())
      extra.push(tz.trim())
    }
  }
  return [...extra, ...COMMON_TIME_ZONES]
}

// Auto-populates profiles.time_zone once on sign-in when it is still null.
// Best-effort: never throws or blocks login on transient offline/network errors.
// Pass `existingTimeZone` (e.g. from get_my_time_zone()) when already known to
// avoid reading profiles.time_zone directly; otherwise checks the profile first
// and uses server-side `only_if_null` so concurrent tabs never overwrite an
// explicit user choice.
export async function syncUserTimeZone(supabase, userId, existingTimeZone) {
  if (!userId) return null
  const detected = detectDeviceTimeZone()
  if (!detected || !isValidTimeZone(detected)) return null
  if (existingTimeZone !== undefined) {
    if (existingTimeZone) return null
  } else {
    try {
      const { data, error } = await supabase.from('profiles').select('time_zone').eq('id', userId).single()
      if (!error && data?.time_zone) return null
    } catch {
      // Fall through to the server-side only_if_null RPC.
    }
  }
  try {
    const { data, error } = await supabase.rpc('set_profile_time_zone', {
      tz: detected,
      only_if_null: true,
    })
    if (error) return null
    return data ?? detected
  } catch {
    return null
  }
}
