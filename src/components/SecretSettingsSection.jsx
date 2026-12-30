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
import { Cap, Card, Note, Segments } from './SettingsParts'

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

const named = (options, labels) => options.map((option) => [option, labels[option]])

// Settings > Secret: small extras that don't need a place in the everyday
// settings. Only there once it's been found (lib/secretSettings.js).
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
        {announced && (
          <p className="status-success">You found the secret settings. They stay under Help and updates on this device.</p>
        )}
      </div>

      <Cap>Opening animation</Cap>
      <Card>
        <Segments
          label="What plays when you open Spesa. Pick one to see it."
          options={named(LAUNCH_LOOKS, LOOK_LABELS)}
          value={look}
          onChange={(l) => {
            setLook(setLaunchLook(l))
            setPlay((p) => ({ count: p.count + 1, on: true }))
          }}
        />
      </Card>
      {prefersReducedMotion() && (
        <Note>Your device is set to reduce motion, so Spesa opens with the still logo instead.</Note>
      )}

      <Cap>Moving between pages</Cap>
      <Card>
        <Segments
          label="How a group, and the pages inside it, open and close."
          options={named(PAGE_OPENINGS, OPENING_LABELS)}
          value={opening}
          onChange={(o) => setOpening(setPageOpening(o))}
        />
      </Card>
      <Note role="status">
        {prefersReducedMotion() ? 'Your device is set to reduce motion, so pages just change.' : OPENING_NOTES[opening]}
      </Note>

      <Cap>Record a payment</Cap>
      <Card>
        <Segments
          label="How the page looks. All three record the same payment."
          options={named(PAYMENT_LOOKS, PAYMENT_LABELS)}
          value={paymentLook}
          onChange={(l) => choosePaymentLook(setPaymentLook(l))}
        />
      </Card>
      <Note role="status">{PAYMENT_NOTES[paymentLook]}</Note>

      <Cap>History</Cap>
      <Card>
        <Segments
          label="How a group's payments are shown."
          options={named(HISTORY_LOOKS, HISTORY_LABELS)}
          value={historyLook}
          onChange={(l) => chooseHistoryLook(setHistoryLook(l))}
        />
      </Card>
      <Note role="status">{HISTORY_NOTES[historyLook]}</Note>

      <Cap>This section</Cap>
      <button type="button" className="set-main is-quiet" onClick={onHide}>
        Hide secret settings
      </button>
      <Note>Hiding it keeps your choices. To bring it back, tap the name Spesa in About 7 times.</Note>

      {play.on && <LaunchAnimation key={play.count} look={look} onDone={() => setPlay((p) => ({ ...p, on: false }))} />}
    </>
  )
}
