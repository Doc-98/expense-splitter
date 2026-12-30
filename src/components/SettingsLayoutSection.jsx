import { useEffect, useRef, useState } from 'react'
import { useTheme } from '../context/ThemeContext'
import { useCurrency } from '../context/CurrencyContext'
import { getStatsPreferences, setStatsPreferences } from '../lib/statsPreferences'
import {
  getGroupViewPreferences,
  setGroupViewPreferences,
  NET_BALANCE_STYLE_OPTIONS,
  ITEM_CATEGORY_DISPLAY_OPTIONS,
  UNINVOLVED_BILL_DISPLAY_OPTIONS,
} from '../lib/groupViewPreferences'
import { GRANULARITIES } from '../lib/granularity'
import { getColorBlindPalette, setColorBlindPalette } from '../lib/colorBlindPalette'
import { getSettingsLook, setSettingsLook, SETTINGS_LOOKS } from '../lib/settingsLook'
import LayoutPicture from './LayoutPicture'
import { Cap, Card, Note, Segments, Toggle } from './SettingsParts'

const named = (options, labels) => options.map((option) => [option, labels[option]])
const THEMES = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['system', 'System'],
]
const SETTINGS_LOOK_LABELS = { list: 'Overview', strip: 'Strip', tiles: 'Tiles' }
const SETTINGS_LOOK_NOTES = {
  list: 'Everything at a glance, each thing on a page of its own.',
  strip: 'A row of names on top, to tap or swipe through.',
  tiles: 'Small pictures of how things are, each opening from the bottom.',
}
const NET_BALANCE_LABELS = { top: 'Above', total: 'Total', note: 'Footnote', off: 'Off' }
const UNINVOLVED_LABELS = { dash: 'Dash', amount: 'Grey amount' }
const ITEM_CATEGORY_LABELS = { label: 'Under each', grouped: 'Grouped' }
const PERIOD_LABELS = { week: 'Week', month: 'Month', year: 'Year', all: 'All' }

// Set by the switch itself: picking another look puts this section in new
// surroundings, and the switch should still be under your finger there.
let justSwitched = false

// Settings > Layout: every "how things look" choice there is, all per device,
// each kept by its own module in lib/. On top, a small made-up group, stats
// page and bill show what the last change did.
export default function SettingsLayoutSection({ onLookChange }) {
  const { mode, setMode } = useTheme()
  const { format } = useCurrency()
  const [stats, setStats] = useState(getStatsPreferences)
  const [group, setGroup] = useState(getGroupViewPreferences)
  const [colorBlind, setColorBlind] = useState(getColorBlindPalette)
  const [look, setLook] = useState(getSettingsLook)
  // What was changed last, and how many times something was: the picture turns
  // to it and lights it up.
  const [changed, setChanged] = useState({ what: null, times: 0 })
  const lookRef = useRef(null)
  const switched = useRef(justSwitched)

  useEffect(() => {
    justSwitched = false
    if (!switched.current) return
    // After the shell has put the page where it starts.
    const frame = requestAnimationFrame(() => {
      switched.current = false
      lookRef.current?.scrollIntoView?.({ block: 'center' })
      lookRef.current?.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  const changes = (what, change) => (value) => {
    change(value)
    setChanged(({ times }) => ({ what, times: times + 1 }))
  }
  const changesStats = (what, partial) => changes(what, (value) => setStats(setStatsPreferences(partial(value))))
  const changesGroup = (what) => changes(what, (value) => setGroup(setGroupViewPreferences({ [what]: value })))

  function pickLook(next) {
    if (next === look) return
    setLook(setSettingsLook(next))
    justSwitched = Boolean(onLookChange)
    onLookChange?.(next)
  }

  return (
    <>
      <LayoutPicture stats={stats} group={group} changed={changed} format={format} />

      <Cap>Appearance</Cap>
      <Card>
        <Segments label="Theme" options={THEMES} value={mode} onChange={setMode} />
        <Toggle
          label="Color-blind friendly colors"
          hint="For the default categories"
          checked={colorBlind}
          onChange={changes('palette', (on) => setColorBlind(setColorBlindPalette(on)))}
        />
        <div ref={lookRef}>
          <Segments
            label="Settings pages"
            options={named(SETTINGS_LOOKS, SETTINGS_LOOK_LABELS)}
            value={look}
            onChange={pickLook}
          >
            <span className="set-sub set-swap" key={look}>
              {SETTINGS_LOOK_NOTES[look]}
            </span>
          </Segments>
        </div>
      </Card>

      <Cap>Group page</Cap>
      <Card>
        <Segments
          label="Overall balance"
          options={named(NET_BALANCE_STYLE_OPTIONS, NET_BALANCE_LABELS)}
          value={group.netBalanceStyle}
          onChange={changesGroup('netBalanceStyle')}
        >
          <span className="set-sub">What you&rsquo;re owed minus what you owe, once there are two debts or more.</span>
        </Segments>
        <Toggle
          label="Color the whole balance line"
          hint="Not just the amount"
          checked={group.highlightFullBalanceLine}
          onChange={changesGroup('highlightFullBalanceLine')}
        />
        <Toggle label="Quick stats" checked={group.showQuickStats} onChange={changesGroup('showQuickStats')} />
        <Toggle
          label="“You lent” and “You borrowed” on bills"
          checked={group.showLentBorrowedStatus}
          onChange={changesGroup('showLentBorrowedStatus')}
        />
        <Segments
          label="Bills you're not in"
          options={named(UNINVOLVED_BILL_DISPLAY_OPTIONS, UNINVOLVED_LABELS)}
          value={group.uninvolvedBillDisplay}
          onChange={changesGroup('uninvolvedBillDisplay')}
        />
      </Card>

      <Cap>A bill</Cap>
      <Card>
        <Segments
          label="Item categories"
          options={named(ITEM_CATEGORY_DISPLAY_OPTIONS, ITEM_CATEGORY_LABELS)}
          value={group.itemCategoryDisplay}
          onChange={changesGroup('itemCategoryDisplay')}
        />
      </Card>

      <Cap>Stats</Cap>
      <Card>
        <Segments
          label="Opens on"
          options={named(GRANULARITIES, PERIOD_LABELS)}
          value={stats.defaultGranularity}
          onChange={changesStats('period', (defaultGranularity) => ({ defaultGranularity }))}
        />
        <Toggle
          label="Show your budgets"
          name="Show your budgets on the stats pages"
          checked={stats.thresholdsPosition !== 'hidden'}
          onChange={changesStats('budgets', (on) => ({ thresholdsPosition: on ? 'top' : 'hidden' }))}
        />
      </Card>
      <Note>All of these are for this device only.</Note>
    </>
  )
}
