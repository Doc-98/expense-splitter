import { useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { APP_VERSION, WHATS_NEW } from '../lib/appVersion'
import { Cap, Card, Words } from './SettingsParts'

// "Check for updates" only means something because vite.config.js sets
// registerType: 'prompt' — a newly-deployed service worker installs in the
// background but waits, rather than silently taking over, until
// updateServiceWorker() below actually activates it. needRefresh flips to
// true once one is waiting; registration.update() is what makes the check
// itself happen on demand instead of waiting for the browser's own
// (much less frequent, unpredictable) periodic check.
export default function SettingsUpdatesSection() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW()

  const [checking, setChecking] = useState(false)
  const [checkedOnce, setCheckedOnce] = useState(false)

  async function checkForUpdate() {
    setChecking(true)
    setCheckedOnce(false)
    try {
      const registration = await navigator.serviceWorker?.getRegistration()
      await registration?.update()
    } catch {
      // No service worker (e.g. running via `npm run dev`, or a browser
      // that blocked it) — nothing to check; the status below just falls
      // back to "you're up to date" either way, which is true enough.
    }
    // registration.update() resolves once the browser's checked and (if
    // there's a new version) started installing it, but useRegisterSW's
    // own needRefresh flag flips a moment after that, asynchronously — this
    // short fixed wait is so the status below reflects wherever it lands
    // rather than a stale "checking" state.
    setTimeout(() => {
      setChecking(false)
      setCheckedOnce(true)
    }, 1000)
  }

  return (
    <>
      <Cap>What&rsquo;s new in {APP_VERSION}</Cap>
      <Card className="is-padded">
        <ul className="whats-new">
          {WHATS_NEW.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Card>

      <Cap>On this device</Cap>
      <Card>
        <div className="set-line">
          <Words label={`Spesa ${APP_VERSION}`} hint={needRefresh ? 'A new version is available' : checkedOnce && !checking ? "You're up to date" : 'Installed now'} />
          {/* Whenever one is waiting, not only after a check: the browser
              looks for them by itself too. */}
          {needRefresh ? (
            <button type="button" className="set-small is-main" onClick={() => updateServiceWorker(true)}>
              Reload to update
            </button>
          ) : (
            <button type="button" className="set-small" onClick={checkForUpdate} disabled={checking}>
              {checking ? 'Checking…' : 'Check for updates'}
            </button>
          )}
        </div>
      </Card>
      <span className="visually-hidden" role="status">
        {needRefresh ? 'A new version is available' : checkedOnce && !checking ? "You're up to date" : ''}
      </span>
    </>
  )
}
