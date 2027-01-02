import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { emailRedirectUrl, peekPendingRedirect, pendingRedirectReason } from '../lib/pendingRedirect'
import { OFFLINE_WIPED_NOTICE_MESSAGE, takeOfflineDraftsWipedNotice } from '../lib/offlineOutbox'
import Drawer from '../components/Drawer'
import FrontDoor, { DoorPicture } from '../components/FrontDoor'
import { KeyIcon, MailIcon } from '../components/icons'

// Shown when someone got here by opening an invite or guest-claim link while
// signed out: once they're in, App.jsx's Shell takes them straight back to it.
const REASON_NOTES = {
  join: "You've been invited to a group. You'll go straight to it.",
  claim: "Someone kept your place in a group. You'll go straight to it.",
  pick: "There's a bill to pick your items on. You'll go straight back to it.",
}

const FORMS = {
  up: { title: 'Take your place', submit: 'Create account' },
  in: { title: 'Welcome back', submit: 'Sign in' },
  link: { title: 'Sign in by email', submit: 'Email me a link' },
  reset: { title: 'A new password', submit: 'Email me a reset link' },
}

// How far down the picture goes to meet a drawer that leaves it room.
const MOST_DOWN = 56
const GAP = 14

// Each of these resolves to { error } or { sent }: what to say about the
// email that's on its way. With neither, a session is coming, and App.jsx's
// Shell takes it from there (back to the invite, or to the groups list).
const ask = {
  async up({ email, password, name, reason }) {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { display_name: name.trim() || email.split('@')[0] },
        emailRedirectTo: emailRedirectUrl(window.location.origin),
      },
    })
    if (error) return { error: error.message }
    if (data.session) return {}
    return {
      sent: reason
        ? `We sent a link to ${email}. Open it, and you go straight to ${reason === 'pick' ? 'the bill' : 'your invite'}.`
        : `We sent a link to ${email}. Open it and your account is ready.`,
    }
  },

  async in({ email, password }) {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    return error ? { error: error.message } : {}
  },

  // shouldCreateUser: false, or an email that isn't registered would silently
  // get a new account with no name: a mistyped one would make an account for
  // a stranger's inbox instead of saying there's none.
  async link({ email }) {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: emailRedirectUrl(window.location.origin), shouldCreateUser: false },
    })
    if (!error) return { sent: `We sent a link to ${email}. Open it on this device and you're signed in.` }
    // GoTrue's own words for this ("Signups not allowed for otp") read like a
    // server error.
    const noAccount = error.message?.toLowerCase().includes('signups not allowed')
    return { error: noAccount ? 'No account found for that email. Close this and choose "Create an account".' : error.message }
  },

  // Works for an account that never had a password too: the emailed link leads
  // to ResetPassword.jsx, which sets one either way. Supabase doesn't say
  // whether the email has an account, so an error here is a real problem.
  async reset({ email }) {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    })
    if (error) return { error: error.message }
    return { sent: `If ${email} has an account, there's a link in it to choose a new password.` }
  },
}

export default function Login() {
  const [form, setForm] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState(null)
  const [sent, setSent] = useState(null)
  const [loading, setLoading] = useState(false)
  const [reason] = useState(() => pendingRedirectReason(peekPendingRedirect()))
  const [offlineWipedNotice] = useState(() => takeOfflineDraftsWipedNotice())
  const pictureRef = useRef(null)
  const formRef = useRef(null)
  const asked = useRef(0)

  // The empty place stays in sight, right above the drawer.
  useLayoutEffect(() => {
    const picture = pictureRef.current
    const panel = form && formRef.current?.closest('.drawer')
    if (!panel) {
      picture.style.translate = ''
      return undefined
    }
    const place = () => {
      const bottom = picture.offsetTop + picture.offsetHeight - window.scrollY
      picture.style.translate = `0 ${Math.min(MOST_DOWN, panel.offsetTop - GAP - bottom)}px`
    }
    place()
    window.addEventListener('resize', place)
    const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    watch?.observe(panel)
    return () => {
      window.removeEventListener('resize', place)
      watch?.disconnect()
    }
  }, [form])

  // One form giving way to another, or to "Check your email".
  useEffect(() => {
    if (form) formRef.current?.querySelector('[data-autofocus]')?.focus({ preventScroll: true })
  }, [form, sent])

  function open(next) {
    asked.current += 1
    setForm(next)
    setError(null)
    setSent(null)
    setLoading(false)
  }

  async function submit(e) {
    e.preventDefault()
    if (loading) return
    const mine = ++asked.current
    setLoading(true)
    setError(null)
    let result
    try {
      result = await ask[form]({ email: email.trim(), password, name, reason })
    } catch (err) {
      result = { error: err.message }
    }
    // On another form, closed, or closing by now.
    if (mine !== asked.current || formRef.current?.closest('[inert]')) return
    if (result.error || result.sent) setLoading(false)
    setError(result.error ?? null)
    setSent(result.sent ?? null)
  }

  const drawer = form && (
    <Drawer title={sent ? 'Check your email' : FORMS[form].title} className="door-drawer" onClose={() => open(null)}>
      {(close) =>
        sent ? (
          <div className="door-sent" ref={formRef}>
            <MailPicture />
            <p role="status" id="door-sent">{sent}</p>
            <button type="button" className="btn-secondary" aria-describedby="door-sent" data-autofocus onClick={close}>
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="door-form" ref={formRef}>
            {form === 'up' && (
              <label>
                Your name
                <input
                  required
                  data-autofocus
                  autoComplete="name"
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex"
                />
              </label>
            )}
            <label>
              Email
              <input
                type="email"
                required
                data-autofocus={form === 'up' ? undefined : true}
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </label>
            {(form === 'up' || form === 'in') && (
              <label>
                Password
                <input
                  type="password"
                  required
                  minLength={6}
                  autoComplete={form === 'up' ? 'new-password' : 'current-password'}
                  aria-describedby={form === 'up' ? 'door-password-hint' : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </label>
            )}
            {form === 'up' && (
              <p className="field-hint" id="door-password-hint">
                At least 6 characters.
              </p>
            )}
            {error && (
              <p className="status-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? 'Please wait…' : FORMS[form].submit}
            </button>
            {form === 'in' && (
              <div className="drawer-actions">
                <button type="button" className="btn-secondary btn-with-icon" onClick={() => open('link')}>
                  <MailIcon size={18} />
                  Email me a link
                </button>
                <button type="button" className="btn-secondary btn-with-icon" onClick={() => open('reset')}>
                  <KeyIcon size={18} />
                  Forgot it?
                </button>
              </div>
            )}
            {(form === 'link' || form === 'reset') && (
              <button type="button" className="drawer-quiet" onClick={() => open('in')}>
                {form === 'link' ? 'Use my password instead' : 'Back to signing in'}
              </button>
            )}
          </form>
        )
      }
    </Drawer>
  )

  return (
    <FrontDoor
      away={Boolean(form)}
      drawer={drawer}
      picture={<DoorPicture ref={pictureRef} name={form === 'up' ? name : ''} asking={form === 'up'} />}
    >
      <p className="door-more">Photograph one, say who had what, and Spesa does the sums.</p>
      {offlineWipedNotice && (
        <p className="status-offline" role="status">
          {OFFLINE_WIPED_NOTICE_MESSAGE}
        </p>
      )}
      {reason && <p className="door-note">{REASON_NOTES[reason]}</p>}
      <div className="door-actions">
        <button type="button" className="btn-primary" aria-haspopup="dialog" onClick={() => open('up')}>
          Create an account
        </button>
        <button type="button" className="btn-secondary" aria-haspopup="dialog" onClick={() => open('in')}>
          I already have one
        </button>
      </div>
    </FrontDoor>
  )
}

function MailPicture() {
  return (
    <svg className="door-mail" width="72" height="72" viewBox="0 0 72 72" fill="none" aria-hidden="true">
      <rect x="8" y="18" width="56" height="40" rx="6" />
      <path d="M10 22l26 20 26-20" />
    </svg>
  )
}
