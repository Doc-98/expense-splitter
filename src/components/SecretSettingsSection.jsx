import { useEffect, useState } from 'react'
import { getLaunchLook, LAUNCH_LOOKS, setLaunchLook } from '../lib/launchPreference'
import { prefersReducedMotion } from '../lib/launchAnimations'
import LaunchAnimation from './LaunchAnimation'

const LOOK_LABELS = { split: 'The split', name: 'The name' }

// Settings > Secret: small extras that don't need a place in the everyday
// settings. Only in the nav once it's been found (lib/secretSettings.js).
// Everything here is per device, like Layout.
export default function SecretSettingsSection({ justFound = false, onHide }) {
  const [look, setLook] = useState(getLaunchLook)
  // Counts the plays, so picking the other look half way starts a fresh one.
  const [play, setPlay] = useState({ count: 0, on: false })
  // Filled in after the first render: a status that arrives with its text
  // already in it isn't read out.
  const [announced, setAnnounced] = useState(false)
  useEffect(() => setAnnounced(justFound), [justFound])

  return (
    <>
      <div role="status">
        {announced && <p className="status-success">You found the secret settings. They stay in the menu on this device.</p>}
      </div>

      <h2 className="settings-section-title">Opening animation</h2>
      <p className="muted">What plays when you open Spesa. Pick one to see it.</p>
      <div className="tab-row">
        {LAUNCH_LOOKS.map((l) => (
          <button
            key={l}
            type="button"
            className={`tab ${look === l ? 'active' : ''}`}
            onClick={() => {
              setLook(setLaunchLook(l))
              setPlay((p) => ({ count: p.count + 1, on: true }))
            }}
            aria-pressed={look === l}
          >
            {LOOK_LABELS[l]}
          </button>
        ))}
      </div>
      {prefersReducedMotion() && (
        <p className="muted">Your device is set to reduce motion, so Spesa opens with the still logo instead.</p>
      )}

      <h2 className="settings-section-title">This section</h2>
      <p className="muted">Hiding it keeps your choices. Tap About 7 times to bring it back.</p>
      <button type="button" className="btn-secondary" onClick={onHide}>
        Hide secret settings
      </button>

      {play.on && <LaunchAnimation key={play.count} look={look} onDone={() => setPlay((p) => ({ ...p, on: false }))} />}
    </>
  )
}
