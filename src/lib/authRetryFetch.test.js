import { describe, it, expect, vi } from 'vitest'
import { createAuthRetryFetch } from './authRetryFetch'

const REST = 'https://x.supabase.co/rest/v1/bills'
const session = (token) => ({ data: { session: { access_token: token } }, error: null })

function authOf(call) {
  const [input, init] = call
  if (input instanceof Request) return input.headers.get('Authorization')
  return new Headers(init?.headers).get('Authorization')
}

describe('createAuthRetryFetch', () => {
  it('passes a non-401 response straight through without refreshing', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }))
    const refreshSession = vi.fn()
    const f = createAuthRetryFetch({ fetchImpl, refreshSession })
    const res = await f(REST, { headers: { Authorization: 'Bearer old' } })
    expect(res.status).toBe(200)
    expect(refreshSession).not.toHaveBeenCalled()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('replays a 401 once with the refreshed token, keeping other headers (plain object)', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }))
    const f = createAuthRetryFetch({ fetchImpl, refreshSession: vi.fn().mockResolvedValue(session('new')) })
    const res = await f(REST, { method: 'POST', body: '{}', headers: { Authorization: 'Bearer old', apikey: 'k' } })
    expect(res.status).toBe(200)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(authOf(fetchImpl.mock.calls[1])).toBe('Bearer new')
    const replayInit = fetchImpl.mock.calls[1][1]
    expect(new Headers(replayInit.headers).get('apikey')).toBe('k')
    expect(replayInit.method).toBe('POST')
    expect(replayInit.body).toBe('{}')
  })

  it('handles Headers instances and entries arrays', async () => {
    for (const headers of [new Headers({ Authorization: 'Bearer old', apikey: 'k' }), [['Authorization', 'Bearer old'], ['apikey', 'k']]]) {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(new Response('', { status: 401 }))
        .mockResolvedValueOnce(new Response('ok', { status: 200 }))
      const f = createAuthRetryFetch({ fetchImpl, refreshSession: vi.fn().mockResolvedValue(session('new')) })
      await f(REST, { headers })
      const replayHeaders = new Headers(fetchImpl.mock.calls[1][1].headers)
      expect(replayHeaders.get('Authorization')).toBe('Bearer new')
      expect(replayHeaders.get('apikey')).toBe('k')
    }
  })

  it('handles a Request input', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }))
    const f = createAuthRetryFetch({ fetchImpl, refreshSession: vi.fn().mockResolvedValue(session('new')) })
    await f(new Request(REST, { headers: { Authorization: 'Bearer old', apikey: 'k' } }))
    const replay = fetchImpl.mock.calls[1][0]
    expect(replay).toBeInstanceOf(Request)
    expect(replay.url).toBe(REST)
    expect(replay.headers.get('Authorization')).toBe('Bearer new')
    expect(replay.headers.get('apikey')).toBe('k')
  })

  it('returns the original 401 when the refresh fails or yields no token', async () => {
    for (const result of [{ data: null, error: new Error('nope') }, { data: { session: null }, error: null }, undefined]) {
      const first = new Response('', { status: 401 })
      const fetchImpl = vi.fn().mockResolvedValueOnce(first)
      const f = createAuthRetryFetch({ fetchImpl, refreshSession: vi.fn().mockResolvedValue(result) })
      expect(await f(REST, {})).toBe(first)
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    }
  })

  it('never retries the auth server itself', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('', { status: 401 }))
    const refreshSession = vi.fn()
    const f = createAuthRetryFetch({ fetchImpl, refreshSession })
    const res = await f('https://x.supabase.co/auth/v1/token?grant_type=refresh_token', {})
    expect(res.status).toBe(401)
    expect(refreshSession).not.toHaveBeenCalled()
  })

  it('coalesces concurrent 401s into one refresh', async () => {
    let resolveRefresh
    const refreshSession = vi.fn(() => new Promise((r) => (resolveRefresh = r)))
    const fetchImpl = vi.fn((_input, init) =>
      Promise.resolve(
        new Response('', { status: new Headers(init?.headers).get('Authorization') === 'Bearer new' ? 200 : 401 }),
      ),
    )
    const f = createAuthRetryFetch({ fetchImpl, refreshSession })
    const a = f(REST, { headers: { Authorization: 'Bearer old' } })
    const b = f(REST, { headers: { Authorization: 'Bearer old' } })
    await vi.waitFor(() => expect(refreshSession).toHaveBeenCalled())
    resolveRefresh(session('new'))
    const [ra, rb] = await Promise.all([a, b])
    expect(refreshSession).toHaveBeenCalledTimes(1)
    expect(ra.status).toBe(200)
    expect(rb.status).toBe(200)
  })
})
