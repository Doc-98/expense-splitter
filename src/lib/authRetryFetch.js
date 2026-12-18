// Wraps the fetch Supabase's client uses for every request (REST and Auth
// alike) so a request that comes back 401 gets exactly one automatic
// do-over: force a fresh session, then replay the same request once. This
// is aimed squarely at the "jwt issued at future" class of failure — a
// client/server clock-skew rejection that a plain retry with the *same*
// token would just hit again, but that a forced refreshSession() call
// usually clears on its own, since it re-derives the token rather than
// reusing the stale one. If the refresh itself fails, or the retried
// request still comes back 401, this gives up and returns that response —
// callers already check `error` (see fetchAllRows.js and every page's load
// functions) and surface it, so a retry that didn't help still ends up
// visible rather than hanging or silently looping.
//
// Kept as a plain factory taking fetchImpl/refreshSession/isAuthUrl rather
// than reaching for the real `fetch` and `supabase.auth` directly, so this
// can be exercised with fakes in isolation instead of only against a real
// Supabase project.
export function createAuthRetryFetch({ fetchImpl = fetch, refreshSession, isAuthUrl } = {}) {
  const isAuth = isAuthUrl || ((url) => url.includes('/auth/v1/'))
  // Shared across concurrent callers so a page that fires off several
  // queries at once (every stats page does) triggers exactly one refresh
  // between them, not one per failed request.
  let refreshInFlight = null

  return async function authRetryFetch(input, init) {
    // Never retry the auth server's own requests — a failed refresh
    // retrying itself is exactly how this loops forever.
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const retryable = !isAuth(url)
    // A Request's body can only be read once, and the first fetch reads it
    // — so the copy for a possible replay has to be taken before sending,
    // not after the 401 (by then clone() throws "body is already used").
    const replayRequest = retryable && input instanceof Request ? input.clone() : null

    const response = await fetchImpl(input, init)
    if (response.status !== 401 || !retryable) return response

    if (!refreshInFlight) {
      refreshInFlight = Promise.resolve(refreshSession()).finally(() => {
        refreshInFlight = null
      })
    }
    const { data, error: refreshError } = (await refreshInFlight) || {}
    const accessToken = data?.session?.access_token
    if (refreshError || !accessToken) return response

    // The replay has to carry the *new* token: supabase-js baked the old
    // one into this request's Authorization header before calling fetch,
    // so replaying `init` untouched just sends the rejected token again.
    const headers = new Headers(replayRequest ? replayRequest.headers : undefined)
    if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value))
    headers.set('Authorization', `Bearer ${accessToken}`)

    if (replayRequest) return fetchImpl(new Request(replayRequest, { ...init, headers }))
    return fetchImpl(input, { ...init, headers })
  }
}
