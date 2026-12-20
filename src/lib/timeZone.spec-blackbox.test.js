// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectDeviceTimeZone, syncUserTimeZone } from './timeZone'

const realDTF = Intl.DateTimeFormat

function mockIntlZone(tz) {
  vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => ({ resolvedOptions: () => ({ timeZone: tz }) }))
}

afterEach(() => {
  vi.restoreAllMocks()
  Intl.DateTimeFormat = realDTF
})

describe('detectDeviceTimeZone', () => {
  it('returns the Intl zone', () => {
    mockIntlZone('Pacific/Auckland')
    expect(detectDeviceTimeZone()).toBe('Pacific/Auckland')
  })

  it('returns a falsy/sensible value when Intl gives nothing', () => {
    mockIntlZone(undefined)
    const tz = detectDeviceTimeZone()
    expect(tz == null || tz === '' || tz === 'UTC' || tz === 'Europe/Rome').toBe(true)
  })

  it('does not throw if Intl.DateTimeFormat throws', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('boom')
    })
    expect(() => detectDeviceTimeZone()).not.toThrow()
  })
})

// Loose supabase mock: any chain resolves; profile row returned by select;
// every update/rpc call is recorded with its arguments.
function makeSupabase(profileTz) {
  const calls = []
  const result = { data: { time_zone: profileTz }, error: null }
  const chain = (path) =>
    new Proxy(function () {}, {
      get: (_t, prop) => {
        if (prop === 'then') return (res, rej) => Promise.resolve(result).then(res, rej)
        return (...args) => {
          calls.push({ path: [...path, prop], args })
          return chain([...path, prop])
        }
      },
    })
  const client = {
    from: (...a) => {
      calls.push({ path: ['from'], args: a })
      return chain(['from'])
    },
    rpc: (...a) => {
      calls.push({ path: ['rpc'], args: a })
      return Promise.resolve({ data: null, error: null })
    },
  }
  const writes = () =>
    calls.filter((c) => c.path.includes('update') || c.path.includes('upsert') || c.path[0] === 'rpc')
  return { client, calls, writes }
}
const carriesZone = (writes, tz) => writes.some((w) => JSON.stringify(w.args).includes(tz))

describe('syncUserTimeZone', () => {
  it('writes the detected zone when profiles.time_zone is null', async () => {
    mockIntlZone('Asia/Tokyo')
    const { client, writes } = makeSupabase(null)
    await syncUserTimeZone(client, 'user-1')
    expect(carriesZone(writes(), 'Asia/Tokyo')).toBe(true)
  })

  it('does nothing when a zone is already stored', async () => {
    mockIntlZone('Asia/Tokyo')
    const { client, writes } = makeSupabase('America/Los_Angeles')
    await syncUserTimeZone(client, 'user-1')
    expect(writes()).toHaveLength(0)
  })

  it('does not write when the device zone is missing', async () => {
    mockIntlZone(undefined)
    const { client, writes } = makeSupabase(null)
    await syncUserTimeZone(client, 'user-1')
    expect(writes()).toHaveLength(0)
  })

  it('does not write an invalid zone string', async () => {
    mockIntlZone('Not/AZone')
    const { client, writes } = makeSupabase(null)
    await syncUserTimeZone(client, 'user-1')
    expect(carriesZone(writes(), 'Not/AZone')).toBe(false)
  })

  it('does nothing without a user id', async () => {
    mockIntlZone('Asia/Tokyo')
    const { client, writes } = makeSupabase(null)
    await syncUserTimeZone(client, null)
    expect(writes()).toHaveLength(0)
  })
})
