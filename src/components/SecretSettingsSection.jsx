import { useEffect, useState } from 'react'
import { getLaunchLook, LAUNCH_LOOKS, setLaunchLook } from '../lib/launchPreference'
import {
  getHistoryLook,
  getPaymentLook,
  HISTORY_LOOKS,
  PAYMENT_LOOKS,
  setHistoryLook,
  setPaymentLook,
} from '../lib/paymentLooks'
import { getPageOpening, PAGE_OPENINGS, setPageOpening } from '../lib/pageOpening'
import { RING_MOST_PEOPLE } from '../lib/paymentRing'
import { prefersReducedMotion } from '../lib/launchAnimations'
import LaunchAnimation from './LaunchAnimation'

const LOOK_LABELS = { split: 'The split', name: 'The name' }
const OPENING_LABELS = { along: 'Comes along', sheet: 'Sheet', side: 'Slide' }
const OPENING_NOTES = {
  along: 'What you tapped travels to its place on the new page.',
  sheet: 'The new page comes up from the bottom, over the one you were on.',
  side: 'The new page comes in from the right.',
}

const PAYMENT_LABELS = { faces: 'Face to face', slip: 'Slip', circle: 'Circle' }
const PAYMENT_NOTES = {
  faces: 'The two of you, with the money between you.',
  slip: 'A receipt that fills in as you go.',
  circle: `Everyone in a circle: tap or drag from who paid to who got it. With more than ${RING_MOST_PEOPLE} people it's face to face.`,
}
const HISTORY_LABELS = { months: 'By month', roll: 'Till roll' }
const HISTORY_NOTES = {
  months: 'A card for each month, and a face to tap for each person.',
  roll: 'One long receipt with every payment on it.',
}

// Settings > Secret: small extras that don't need a place in the everyday
// settings. Only in the nav once it's been found (lib/secretSettings.js).
// Everything here is per device, like Layout.
export default function SecretSettingsSection({ justFound = false, onHide }) {
  const [look, setLook] = useState(getLaunchLook)
  const [opening, setOpening] = useState(getPageOpening)
  const [paymentLook, choosePaymentLook] = useState(getPaymentLook)
  const [historyLook, chooseHistoryLook] = useState(getHistoryLook)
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
      <Tabs
        options={LAUNCH_LOOKS}
        labels={LOOK_LABELS}
        value={look}
        onChange={(l) => {
          setLook(setLaunchLook(l))
          setPlay((p) => ({ count: p.count + 1, on: true }))
        }}
      />
      {prefersReducedMotion() && (
        <p className="muted">Your device is set to reduce motion, so Spesa opens with the still logo instead.</p>
      )}

      <h2 className="settings-section-title">Moving between pages</h2>
      <p className="muted">How a group, and the pages inside it, open and close.</p>
      <Tabs options={PAGE_OPENINGS} labels={OPENING_LABELS} value={opening} onChange={(o) => setOpening(setPageOpening(o))} />
      <p className="muted" role="status">
        {prefersReducedMotion() ? 'Your device is set to reduce motion, so pages just change.' : OPENING_NOTES[opening]}
      </p>

      <h2 className="settings-section-title">Record a payment</h2>
      <p className="muted">How the page looks. All three record the same payment.</p>
      <Tabs options={PAYMENT_LOOKS} labels={PAYMENT_LABELS} value={paymentLook} onChange={(l) => choosePaymentLook(setPaymentLook(l))} />
      <p className="muted" role="status">
        {PAYMENT_NOTES[paymentLook]}
      </p>

      <h2 className="settings-section-title">History</h2>
      <p className="muted">How a group's payments are shown.</p>
      <Tabs options={HISTORY_LOOKS} labels={HISTORY_LABELS} value={historyLook} onChange={(l) => chooseHistoryLook(setHistoryLook(l))} />
      <p className="muted" role="status">
        {HISTORY_NOTES[historyLook]}
      </p>

      <h2 className="settings-section-title">This section</h2>
      <p className="muted">Hiding it keeps your choices. Tap About 7 times to bring it back.</p>
      <button type="button" className="btn-secondary" onClick={onHide}>
        Hide secret settings
      </button>

      {play.on && <LaunchAnimation key={play.count} look={look} onDone={() => setPlay((p) => ({ ...p, on: false }))} />}
    </>
  )
}

function Tabs({ options, labels, value, onChange }) {
  return (
    <div className="tab-row">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          className={`tab ${value === option ? 'active' : ''}`}
          onClick={() => onChange(option)}
          aria-pressed={value === option}
        >
          {labels[option]}
        </button>
      ))}
    </div>
  )
}
