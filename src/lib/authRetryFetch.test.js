// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createAuthRetryFetch } from './authRetryFetch'

function makeResponse(status, body = '') {
  return new Response(body, { status })
}

function getHeader(input, init, name) {
  if (init?.headers) {
    return new Headers(init.headers).get(name)
  }
  if (input instanceof Request) {
    return input.headers.get(name)
  }
  return null
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('createAuthRetryFetch', () => {
  it('passes through non-401 responses without refreshing the session', async () => {
    const refreshSession = vi.fn()
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(200, 'ok'))
      .mockResolvedValueOnce(makeResponse(403, 'forbidden'))
      .mockResolvedValueOnce(makeResponse(500, 'boom'))

    const retryFetch = createAuthRetryFetch({ refreshSession, fetchImpl })

    expect((await retryFetch('https://proj.supabase.co/rest/v1/bills', { headers: { apikey: 'k' } })).status).toBe(200)
    expect((await retryFetch('https://proj.supabase.co/rest/v1/bills', { headers: { apikey: 'k' } })).status).toBe(403)
    expect((await retryFetch('https://proj.supabase.co/rest/v1/bills', { headers: { apikey: 'k' } })).status).toBe(500)

    expect(refreshSession).not.toHaveBeenCalled()
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('never retries /auth/v1/ URLs on 401 (string, URL, or Request)', async () => {
    const refreshSession = vi.fn()
    const fetchImpl = vi.fn().mockImplementation(async () => makeResponse(401, 'auth-401'))
    const retryFetch = createAuthRetryFetch({ refreshSession, fetchImpl })

    const r1 = await retryFetch('https://proj.supabase.co/auth/v1/token?grant_type=refresh_token', { method: 'POST' })
    const r2 = await retryFetch(new URL('https://proj.supabase.co/auth/v1/user'))
    const r3 = await retryFetch(new Request('https://proj.supabase.co/auth/v1/logout', { method: 'POST' }))

    expect(r1.status).toBe(401)
    expect(r2.status).toBe(401)
    expect(r3.status).toBe(401)
    expect(refreshSession).not.toHaveBeenCalled()
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('injects the refreshed JWT into plain-object headers without mutating caller init', async () => {
    const refreshSession = vi.fn().mockResolvedValue({
      data: { session: { access_token: 'fresh-jwt-obj' } },
      error: null,
    })
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(401, 'expired'))
      .mockResolvedValueOnce(makeResponse(200, 'replayed'))

    const retryFetch = createAuthRetryFetch({ refreshSession, fetchImpl })
    const originalHeaders = { Authorization: 'Bearer stale-jwt', apikey: 'anon-key', 'X-Trace': 't1' }
    const init = { method: 'GET', headers: originalHeaders }

    const res = await retryFetch('https://proj.supabase.co/rest/v1/bills', init)

    expect(res.status).toBe(200)
    expect(await res.text()).toBe('replayed')
    expect(refreshSession).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledTimes(2)

    const [retryInput, retryInit] = fetchImpl.mock.calls[1]
    expect(getHeader(retryInput, retryInit, 'authorization')).toBe('Bearer fresh-jwt-obj')
    expect(getHeader(retryInput, retryInit, 'apikey')).toBe('anon-key')
    expect(getHeader(retryInput, retryInit, 'x-trace')).toBe('t1')
    // Caller's object must not be mutated
    expect(originalHeaders.Authorization).toBe('Bearer stale-jwt')
  })

  it('replaces lowercase authorization header cleanly without leaving stale duplicates', async () => {
    const refreshSession = vi.fn().mockResolvedValue({
      data: { session: { access_token: 'fresh-lower' } },
      error: null,
    })
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(401))
      .mockResolvedValueOnce(makeResponse(200))

    const retryFetch = createAuthRetryFetch({ refreshSession, fetchImpl })
    await retryFetch('https://proj.supabase.co/rest/v1/items', {
      headers: { authorization: 'Bearer old-lower', apikey: 'anon' },
    })

    const [retryInput, retryInit] = fetchImpl.mock.calls[1]
    expect(getHeader(retryInput, retryInit, 'authorization')).toBe('Bearer fresh-lower')
    expect(getHeader(retryInput, retryInit, 'apikey')).toBe('anon')
  })

  it('injects the refreshed JWT when init.headers is a Headers instance without mutating it', async () => {
    const refreshSession = vi.fn().mockResolvedValue({
      data: { session: { access_token: 'fresh-jwt-headers' } },
      error: null,
    })
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(401))
      .mockResolvedValueOnce(makeResponse(200, 'ok-headers'))

    const retryFetch = createAuthRetryFetch({ refreshSession, fetchImpl })
    const headers = new Headers({ Authorization: 'Bearer stale-headers', apikey: 'anon-key' })

    const res = await retryFetch('https://proj.supabase.co/rest/v1/groups', { headers })

    expect(res.status).toBe(200)
    const [retryInput, retryInit] = fetchImpl.mock.calls[1]
    expect(getHeader(retryInput, retryInit, 'authorization')).toBe('Bearer fresh-jwt-headers')
    expect(getHeader(retryInput, retryInit, 'apikey')).toBe('anon-key')
    expect(headers.get('authorization')).toBe('Bearer stale-headers')
  })

  it('injects the refreshed JWT when init.headers is an entries array without mutating it', async () => {
    const refreshSession = vi.fn().mockResolvedValue({
      data: { session: { access_token: 'fresh-jwt-entries' } },
      error: null,
    })
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(401))
      .mockResolvedValueOnce(makeResponse(200, 'ok-entries'))

    const retryFetch = createAuthRetryFetch({ refreshSession, fetchImpl })
    const entries = [
      ['Authorization', 'Bearer stale-entries'],
      ['apikey', 'anon-key'],
    ]

    const res = await retryFetch('https://proj.supabase.co/rest/v1/groups', { headers: entries })

    expect(res.status).toBe(200)
    const [retryInput, retryInit] = fetchImpl.mock.calls[1]
    expect(getHeader(retryInput, retryInit, 'authorization')).toBe('Bearer fresh-jwt-entries')
    expect(getHeader(retryInput, retryInit, 'apikey')).toBe('anon-key')
    expect(entries[0][1]).toBe('Bearer stale-entries')
  })

  it('injects the refreshed JWT when init is omitted entirely', async () => {
    const refreshSession = vi.fn().mockResolvedValue({
      data: { session: { access_token: 'fresh-jwt-no-init' } },
      error: null,
    })
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(401))
      .mockResolvedValueOnce(makeResponse(200))

    const retryFetch = createAuthRetryFetch({ refreshSession, fetchImpl })
    const res = await retryFetch('https://proj.supabase.co/rest/v1/bills')

    expect(res.status).toBe(200)
    const [retryInput, retryInit] = fetchImpl.mock.calls[1]
    expect(getHeader(retryInput, retryInit, 'authorization')).toBe('Bearer fresh-jwt-no-init')
  })

  it('injects the refreshed JWT when input is a Request instance and preserves its other headers', async () => {
    const refreshSession = vi.fn().mockResolvedValue({
      data: { session: { access_token: 'fresh-jwt-req' } },
      error: null,
    })
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(401))
      .mockResolvedValueOnce(makeResponse(200, 'ok-req'))

    const retryFetch = createAuthRetryFetch({ refreshSession, fetchImpl })
    const req = new Request('https://proj.supabase.co/rest/v1/bills', {
      method: 'GET',
      headers: { Authorization: 'Bearer stale-req', apikey: 'anon-req', 'X-Mode': 'full' },
    })

    const res = await retryFetch(req)

    expect(res.status).toBe(200)
    const [retryInput, retryInit] = fetchImpl.mock.calls[1]
    expect(getHeader(retryInput, retryInit, 'authorization')).toBe('Bearer fresh-jwt-req')
    expect(getHeader(retryInput, retryInit, 'apikey')).toBe('anon-req')
    expect(getHeader(retryInput, retryInit, 'x-mode')).toBe('full')
    expect(req.headers.get('authorization')).toBe('Bearer stale-req')
  })

  it('returns the original 401 without replaying when refreshSession returns an error or no access_token', async () => {
    for (const badResult of [
      { data: { session: null }, error: { message: 'Invalid Refresh Token' } },
      { data: { session: { access_token: 'ignored' } }, error: { message: 'Auth failed' } },
      { data: { session: null }, error: null },
      { data: { session: {} }, error: null },
      { data: null, error: null },
    ]) {
      const original401 = makeResponse(401, 'orig-401')
      const refreshSession = vi.fn().mockResolvedValue(badResult)
      const fetchImpl = vi.fn().mockResolvedValueOnce(original401)

      const retryFetch = createAuthRetryFetch({ refreshSession, fetchImpl })
      const res = await retryFetch('https://proj.supabase.co/rest/v1/bills', {
        headers: { Authorization: 'Bearer stale' },
      })

      expect(res).toBe(original401)
      expect(refreshSession).toHaveBeenCalledTimes(1)
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    }
  })

  it('retries at most once even if the replayed request also returns 401', async () => {
    const refreshSession = vi.fn().mockResolvedValue({
      data: { session: { access_token: 'fresh-still-401' } },
      error: null,
    })
    const second401 = makeResponse(401, 'still-unauthorized')
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(401, 'first'))
      .mockResolvedValueOnce(second401)

    const retryFetch = createAuthRetryFetch({ refreshSession, fetchImpl })
    const res = await retryFetch('https://proj.supabase.co/rest/v1/bills', {
      headers: { Authorization: 'Bearer stale' },
    })

    expect(res).toBe(second401)
    expect(refreshSession).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('coalesces concurrent 401s into a single refreshSession call and replays all with the fresh JWT', async () => {
    const gate = deferred()
    const refreshSession = vi.fn().mockReturnValue(gate.promise)
    let callCount = 0
    const fetchImpl = vi.fn().mockImplementation(async (input, init) => {
      callCount += 1
      const auth = getHeader(input, init, 'authorization')
      if (auth === 'Bearer fresh-shared') {
        const url = typeof input === 'string' ? input : input.url
        return makeResponse(200, `ok:${url}`)
      }
      return makeResponse(401, `stale:${callCount}`)
    })

    const retryFetch = createAuthRetryFetch({ refreshSession, fetchImpl })

    const p1 = retryFetch('https://proj.supabase.co/rest/v1/bills', { headers: { Authorization: 'Bearer old' } })
    const p2 = retryFetch('https://proj.supabase.co/rest/v1/items', { headers: { Authorization: 'Bearer old' } })
    const p3 = retryFetch('https://proj.supabase.co/rest/v1/groups', { headers: { Authorization: 'Bearer old' } })

    // Wait a microtask tick so all 3 initial fetches have returned 401 and entered refresh
    await Promise.resolve()
    await Promise.resolve()
    expect(refreshSession).toHaveBeenCalledTimes(1)

    gate.resolve({ data: { session: { access_token: 'fresh-shared' } }, error: null })
    const [r1, r2, r3] = await Promise.all([p1, p2, p3])

    expect(refreshSession).toHaveBeenCalledTimes(1)
    expect(await r1.text()).toBe('ok:https://proj.supabase.co/rest/v1/bills')
    expect(await r2.text()).toBe('ok:https://proj.supabase.co/rest/v1/items')
    expect(await r3.text()).toBe('ok:https://proj.supabase.co/rest/v1/groups')
  })

  it('starts a new refresh for a later 401 after an earlier single-flight refresh settles', async () => {
    const refreshSession = vi
      .fn()
      .mockResolvedValueOnce({ data: { session: { access_token: 'token-1' } }, error: null })
      .mockResolvedValueOnce({ data: { session: { access_token: 'token-2' } }, error: null })

    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(401))
      .mockResolvedValueOnce(makeResponse(200, 'first-ok'))
      .mockResolvedValueOnce(makeResponse(401))
      .mockResolvedValueOnce(makeResponse(200, 'second-ok'))

    const retryFetch = createAuthRetryFetch({ refreshSession, fetchImpl })

    const first = await retryFetch('https://proj.supabase.co/rest/v1/bills', { headers: { Authorization: 'Bearer s1' } })
    expect(await first.text()).toBe('first-ok')
    expect(getHeader(fetchImpl.mock.calls[1][0], fetchImpl.mock.calls[1][1], 'authorization')).toBe('Bearer token-1')

    const second = await retryFetch('https://proj.supabase.co/rest/v1/bills', { headers: { Authorization: 'Bearer s2' } })
    expect(await second.text()).toBe('second-ok')
    expect(getHeader(fetchImpl.mock.calls[3][0], fetchImpl.mock.calls[3][1], 'authorization')).toBe('Bearer token-2')
    expect(refreshSession).toHaveBeenCalledTimes(2)
  })

  it('replays a Request with a body even though the first fetch consumed it', async () => {
    const bodies = []
    let call = 0
    const fetchImpl = vi.fn(async (input, init) => {
      bodies.push(await new Request(input, init).text()) // reads the stream, as real fetch does
      call += 1
      return makeResponse(call === 1 ? 401 : 200)
    })
    const refreshSession = vi.fn().mockResolvedValue({ data: { session: { access_token: 'fresh' } }, error: null })
    const f = createAuthRetryFetch({ fetchImpl, refreshSession })
    const req = new Request('https://x.supabase.co/rest/v1/bills', {
      method: 'POST',
      body: '{"title":"Rent"}',
      headers: { Authorization: 'Bearer stale', 'Content-Type': 'application/json' },
    })

    const res = await f(req)
    expect(res.status).toBe(200)
    expect(bodies).toEqual(['{"title":"Rent"}', '{"title":"Rent"}'])
    const replay = fetchImpl.mock.calls[1][0]
    expect(replay.method).toBe('POST')
    expect(replay.headers.get('Authorization')).toBe('Bearer fresh')
  })
})

