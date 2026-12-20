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

export function detectDeviceTimeZone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return typeof tz === 'string' && tz.trim().length > 0 ? tz.trim() : 'UTC'
  } catch {
    return 'UTC'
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
export async function syncUserTimeZone(supabase, userId, existingTimeZone) {
  if (!userId || existingTimeZone) return null
  const detected = detectDeviceTimeZone()
  if (!detected) return null
  try {
    const { data, error } = await supabase.rpc('set_profile_time_zone', { tz: detected })
    if (error) return null
    return data ?? detected
  } catch {
    return null
  }
}
