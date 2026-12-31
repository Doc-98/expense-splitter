import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import FrontDoor from '../components/FrontDoor'
import { LoadingState, SkeletonLines } from '../components/Skeleton'

// Landed on from the link in a password-reset email (Login.jsx's "Forgot
// it?" → supabase.auth.resetPasswordForEmail). Confirming that link
// establishes a temporary "recovery" session before this page ever
// mounts — supabase-js parses it straight out of the URL on load — which
// is exactly what session (from AuthContext, the same one every other
// page already reads) reflects here: undefined while that's still being
// sorted out, null if the link was invalid/expired/already used (or
// someone just navigated here directly with no link at all), or a real
// session once it's genuinely landed. No separate token-handling code
// needed on this page at all.
//
// supabase.auth.updateUser({ password }) below works identically whether
// this account already had a password or never did — the same flow that
// fixes "forgot my password" also fixes "this account only ever existed
// via magic link and has no password to forget" (see the comment on
// `reset` in Login.jsx).
export default function ResetPassword() {
  const { session } = useAuth()
  const navigate = useNavigate()

  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    setStatus(null)

    if (password !== confirmPassword) {
      setStatus({ type: 'error', text: "Passwords don't match." })
      return
    }

    setLoading(true)
    const { error } = await supabase.auth.updateUser({ password })
    setLoading(false)

    if (error) {
      setStatus({ type: 'error', text: error.message })
      return
    }

    setDone(true)
  }

  return (
    <FrontDoor>
      <div className="door-panel">
        <h2>{done ? 'All set' : 'Choose a new password'}</h2>
        {done ? (
          <>
            <p className="status-success" role="status">Password updated — you're signed in.</p>
            <button type="button" className="btn-primary" onClick={() => navigate('/', { replace: true })}>
              Continue
            </button>
          </>
        ) : session === undefined ? (
          <LoadingState label="Checking your link…">
            <SkeletonLines count={2} />
          </LoadingState>
        ) : session === null ? (
          <>
            <p className="status-error" role="alert">
              This reset link is invalid or has expired. Request a new one from the sign-in page.
            </p>
            <button type="button" className="btn-secondary" onClick={() => navigate('/login', { replace: true })}>
              Back to sign in
            </button>
          </>
        ) : (
          <form onSubmit={handleSubmit} className="door-form">
            <label>
              New password
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={6}
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
            </label>
            <label>
              Confirm new password
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
              />
            </label>
            <p className="field-hint">At least 6 characters.</p>
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? 'Saving…' : 'Set new password'}
            </button>
          </form>
        )}

        {status && (
          <p className={status.type === 'error' ? 'status-error' : 'status-success'} role={status.type === 'error' ? 'alert' : 'status'}>
            {status.text}
          </p>
        )}
      </div>
    </FrontDoor>
  )
}
