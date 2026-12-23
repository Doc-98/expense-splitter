import { useState } from 'react'
import { useTheme } from '../context/ThemeContext'
import { useCurrency } from '../context/CurrencyContext'
import { getStatsPreferences, setStatsPreferences, THRESHOLDS_POSITION_OPTIONS } from '../lib/statsPreferences'
import {
  getGroupViewPreferences,
  setGroupViewPreferences,
  PAYMENT_FORM_LAYOUT_OPTIONS,
  NET_BALANCE_STYLE_OPTIONS,
  ITEM_CATEGORY_DISPLAY_OPTIONS,
  UNINVOLVED_BILL_DISPLAY_OPTIONS,
} from '../lib/groupViewPreferences'
import { GRANULARITIES, granularityLabel } from '../lib/granularity'
import { DEFAULT_CATEGORIES } from '../lib/categories'
import { categoryColor } from '../lib/categoryPalette'
import { getColorBlindPalette, setColorBlindPalette } from '../lib/colorBlindPalette'
import { ChevronIcon } from './icons'
import NetBalanceLine from './NetBalanceLine'

const THEME_MODES = ['light', 'dark', 'system']
const THEME_MODE_LABELS = { light: 'Light', dark: 'Dark', system: 'System' }
const PAYMENT_FORM_LAYOUT_LABELS = { dropdowns: 'Dropdowns', avatars: 'Avatars' }
const THRESHOLDS_POSITION_LABELS = { top: 'Top', bottom: 'Bottom', hidden: 'Hidden' }
const NET_BALANCE_STYLE_LABELS = { top: 'Above', total: 'Total', note: 'Footnote', off: 'Off' }
const UNINVOLVED_BILL_DISPLAY_LABELS = { dash: 'Dash', amount: 'Grey amount' }
const ITEM_CATEGORY_DISPLAY_LABELS = { label: 'Under each item', grouped: 'Grouped' }

// Dummy figures for the previews below — never real user data, just
// standing in for it (see each preview's own comment for why those
// particular numbers/names). Picked once, outside the component, rather
// than computed on every render.
const PREVIEW_GROCERIES = DEFAULT_CATEGORIES.find((c) => c.name === 'Groceries')
const PREVIEW_TRANSPORT = DEFAULT_CATEGORIES.find((c) => c.name === 'Transport')
const PREVIEW_HOUSEHOLD = DEFAULT_CATEGORIES.find((c) => c.name === 'Household')

// Every per-device "how things are laid out" preference in the app,
// pulled into one place — previously scattered across Profile
// (Appearance, Stats) and Groups (its own Display heading). None of that
// moved storage-wise (theme still lives in ThemeContext's own
// localStorage key, Stats prefs in statsPreferences.js, the rest in
// groupViewPreferences.js) — only where the *controls* live moved, same
// as Split-with avatar size did a couple of rounds ago. Genuinely
// self-contained like every other Settings section: reads each
// preference fresh via useState(getter), writes straight back through
// each one's own setter.
//
// Five of the rows below (the switches, Record a payment layout, and
// Budgets position) can reveal a live preview of what the setting
// actually changes — this component's own idea of what a settings page
// should do, not something these particular controls needed on their
// own. `openPreview` is deliberately a single key, not a set: only one
// preview is ever open at once (opening a new one closes whichever was
// open), so the page never turns into a wall of expanded examples. A
// row's own label toggles its preview open/closed; changing the row's
// value (flipping the switch, tapping a tab) always opens it, on the
// theory that seeing the effect of the change you just made is more
// useful than requiring a second tap for it. Each preview is real
// markup/CSS this app already uses elsewhere (.stats-summary.is-slim,
// .balance-line, .card-list-item, .avatar) with a couple of exceptions
// noted at each one, not a separate mini design system of its own.
export default function SettingsLayoutSection() {
  const { mode, setMode } = useTheme()
  const { format } = useCurrency()
  const [statsPrefs, setStatsPrefsState] = useState(getStatsPreferences)
  const [groupPrefs, setGroupPrefsState] = useState(getGroupViewPreferences)
  const [colorBlind, setColorBlindState] = useState(getColorBlindPalette)
  const [openPreview, setOpenPreview] = useState(null)

  function updateStatsPref(partial) {
    setStatsPrefsState(setStatsPreferences(partial))
  }

  function updateGroupPref(partial) {
    setGroupPrefsState(setGroupViewPreferences(partial))
  }

  function toggleLabel(key) {
    setOpenPreview((cur) => (cur === key ? null : key))
  }

  return (
    <>
      <h2 className="settings-section-title">Appearance</h2>
      <div className="settings-row">
        <span>Theme</span>
      </div>
      <div className="tab-row">
        {THEME_MODES.map((m) => (
          <button
            key={m}
            type="button"
            className={`tab ${mode === m ? 'active' : ''}`}
            onClick={() => setMode(m)}
            aria-pressed={mode === m}
          >
            {THEME_MODE_LABELS[m]}
          </button>
        ))}
      </div>
      <p className="muted">"System" follows your device's own light/dark setting, live.</p>

      <div className={openPreview === 'colorBlind' ? 'is-open' : ''}>
        <div className="settings-row">
          <button type="button" className="settings-row-label-btn" onClick={() => toggleLabel('colorBlind')}>
            Color-blind friendly category colors
            <ChevronIcon size={14} className="settings-row-chevron" />
          </button>
          <label className="switch">
            <input
              type="checkbox"
              checked={colorBlind}
              onChange={(e) => {
                setColorBlindState(setColorBlindPalette(e.target.checked))
                setOpenPreview('colorBlind')
              }}
              aria-label="Color-blind friendly category colors"
            />
            <span className="switch-slider" />
          </label>
        </div>
        <div className="xwrap">
          <div className="xinner">
            <div className="settings-preview-box">
              <p className="settings-preview-eyebrow">Preview</p>
              {/* The seven default category colours, painted through
                  categoryColor() like everywhere else, so this follows
                  the switch (and the theme) live. */}
              <ul className="settings-preview-categories">
                {DEFAULT_CATEGORIES.map((c) => (
                  <li key={c.name}>
                    <span className="category-dot" style={{ background: categoryColor(c.color) }} />
                    {c.name}
                  </li>
                ))}
              </ul>
              <p className="settings-preview-empty-note">
                Tells the default category colors apart by lightness, not just hue. Custom colors stay as chosen. Only on this device.
              </p>
            </div>
          </div>
        </div>
      </div>

      <h2 className="settings-section-title">Stats</h2>
      <div className="settings-row">
        <span>Default period</span>
      </div>
      <div className="tab-row time-range-tabs">
        {GRANULARITIES.map((g) => (
          <button
            key={g}
            type="button"
            className={`tab ${statsPrefs.defaultGranularity === g ? 'active' : ''}`}
            onClick={() => updateStatsPref({ defaultGranularity: g })}
            aria-pressed={statsPrefs.defaultGranularity === g}
          >
            {granularityLabel(g)}
          </button>
        ))}
      </div>

      <div className={openPreview === 'budgetsPosition' ? 'is-open' : ''}>
        <div className="settings-row">
          <button type="button" className="settings-row-label-btn" onClick={() => toggleLabel('budgetsPosition')}>
            Budgets position on stats pages
            <ChevronIcon size={14} className="settings-row-chevron" />
          </button>
        </div>
        <div className="tab-row">
          {THRESHOLDS_POSITION_OPTIONS.map((p) => (
            <button
              key={p}
              type="button"
              className={`tab ${statsPrefs.thresholdsPosition === p ? 'active' : ''}`}
              onClick={() => {
                updateStatsPref({ thresholdsPosition: p })
                setOpenPreview('budgetsPosition')
              }}
              aria-pressed={statsPrefs.thresholdsPosition === p}
            >
              {THRESHOLDS_POSITION_LABELS[p]}
            </button>
          ))}
        </div>
        <div className="xwrap">
          <div className="xinner">
            <div className="settings-preview-box">
              <p className="settings-preview-eyebrow">Preview</p>
              <BudgetsPositionPreview position={statsPrefs.thresholdsPosition} format={format} />
            </div>
          </div>
        </div>
      </div>

      <h2 className="settings-section-title">Group pages</h2>

      <div className={openPreview === 'quickStats' ? 'is-open' : ''}>
        <div className="settings-row">
          <button type="button" className="settings-row-label-btn" onClick={() => toggleLabel('quickStats')}>
            Show Quick stats on the group page
            <ChevronIcon size={14} className="settings-row-chevron" />
          </button>
          <label className="switch">
            <input
              type="checkbox"
              checked={groupPrefs.showQuickStats}
              onChange={(e) => {
                updateGroupPref({ showQuickStats: e.target.checked })
                setOpenPreview('quickStats')
              }}
              aria-label="Show Quick stats on the group page"
            />
            <span className="switch-slider" />
          </label>
        </div>
        <div className="xwrap">
          <div className="xinner">
            <div className="settings-preview-box">
              <p className="settings-preview-eyebrow">Preview</p>
              {groupPrefs.showQuickStats ? (
                <div className="stats-summary is-slim">
                  <div className="stats-summary-item">
                    <span className="stats-summary-value mono">{format(42)}</span>
                    <span className="muted">this week</span>
                  </div>
                  <div className="stats-summary-item">
                    <span className="stats-summary-value mono">{format(186.5)}</span>
                    <span className="muted">this month</span>
                  </div>
                </div>
              ) : (
                <p className="settings-preview-empty-note">
                  Hidden — the group page goes straight from the balance to the action buttons.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className={openPreview === 'lentBorrowed' ? 'is-open' : ''}>
        <div className="settings-row">
          <button type="button" className="settings-row-label-btn" onClick={() => toggleLabel('lentBorrowed')}>
            Show "You lent/borrowed" on each bill
            <ChevronIcon size={14} className="settings-row-chevron" />
          </button>
          <label className="switch">
            <input
              type="checkbox"
              checked={groupPrefs.showLentBorrowedStatus}
              onChange={(e) => {
                updateGroupPref({ showLentBorrowedStatus: e.target.checked })
                setOpenPreview('lentBorrowed')
              }}
              aria-label="Show 'You lent' or 'You borrowed' status on each bill"
            />
            <span className="switch-slider" />
          </label>
        </div>
        <div className="xwrap">
          <div className="xinner">
            <div className="settings-preview-box">
              <p className="settings-preview-eyebrow">Preview</p>
              <LentBorrowedPreview on={groupPrefs.showLentBorrowedStatus} format={format} />
            </div>
          </div>
        </div>
      </div>

      <div className={openPreview === 'uninvolvedBills' ? 'is-open' : ''}>
        <div className="settings-row">
          <button type="button" className="settings-row-label-btn" onClick={() => toggleLabel('uninvolvedBills')}>
            Bills you're not in
            <ChevronIcon size={14} className="settings-row-chevron" />
          </button>
        </div>
        <div className="tab-row">
          {UNINVOLVED_BILL_DISPLAY_OPTIONS.map((o) => (
            <button
              key={o}
              type="button"
              className={`tab ${groupPrefs.uninvolvedBillDisplay === o ? 'active' : ''}`}
              onClick={() => {
                updateGroupPref({ uninvolvedBillDisplay: o })
                setOpenPreview('uninvolvedBills')
              }}
              aria-pressed={groupPrefs.uninvolvedBillDisplay === o}
            >
              {UNINVOLVED_BILL_DISPLAY_LABELS[o]}
            </button>
          ))}
        </div>
        <div className="xwrap">
          <div className="xinner">
            <div className="settings-preview-box">
              <p className="settings-preview-eyebrow">Preview</p>
              <UninvolvedBillPreview
                display={groupPrefs.uninvolvedBillDisplay}
                showStatus={groupPrefs.showLentBorrowedStatus}
                format={format}
              />
            </div>
          </div>
        </div>
      </div>
      <p className="muted">
        What a bill shows in the list when you didn't pay for it and aren't sharing it. Dash leaves
        the amount out; you can still see it by opening the bill.
      </p>

      <div className={openPreview === 'highlightBalance' ? 'is-open' : ''}>
        <div className="settings-row">
          <button type="button" className="settings-row-label-btn" onClick={() => toggleLabel('highlightBalance')}>
            Highlight the whole balance line
            <ChevronIcon size={14} className="settings-row-chevron" />
          </button>
          <label className="switch">
            <input
              type="checkbox"
              checked={groupPrefs.highlightFullBalanceLine}
              onChange={(e) => {
                updateGroupPref({ highlightFullBalanceLine: e.target.checked })
                setOpenPreview('highlightBalance')
              }}
              aria-label="Highlight the whole balance line red or green, not just the amount"
            />
            <span className="switch-slider" />
          </label>
        </div>
        <div className="xwrap">
          <div className="xinner">
            <div className="settings-preview-box">
              <p className="settings-preview-eyebrow">Preview</p>
              <BalanceLinePreview on={groupPrefs.highlightFullBalanceLine} format={format} />
            </div>
          </div>
        </div>
      </div>
      <p className="muted">
        Applies to the "You owe…" / "…owes you" lines under a group's title. On (the default) colors
        the whole line; off leaves the line in the ordinary text color and colors only the amount.
      </p>

      <div className={openPreview === 'netBalance' ? 'is-open' : ''}>
        <div className="settings-row">
          <button type="button" className="settings-row-label-btn" onClick={() => toggleLabel('netBalance')}>
            Net balance
            <ChevronIcon size={14} className="settings-row-chevron" />
          </button>
        </div>
        <div className="tab-row">
          {NET_BALANCE_STYLE_OPTIONS.map((o) => (
            <button
              key={o}
              type="button"
              className={`tab ${groupPrefs.netBalanceStyle === o ? 'active' : ''}`}
              onClick={() => {
                updateGroupPref({ netBalanceStyle: o })
                setOpenPreview('netBalance')
              }}
              aria-pressed={groupPrefs.netBalanceStyle === o}
            >
              {NET_BALANCE_STYLE_LABELS[o]}
            </button>
          ))}
        </div>
        <div className="xwrap">
          <div className="xinner">
            <div className="settings-preview-box">
              <p className="settings-preview-eyebrow">Preview</p>
              <NetBalancePreview
                layout={groupPrefs.netBalanceStyle}
                highlight={groupPrefs.highlightFullBalanceLine}
                format={format}
              />
            </div>
          </div>
        </div>
      </div>
      <p className="muted">
        What you're owed minus what you owe in a group, once there are two or more debts to add up.
        Above puts it first; Total puts it under a thin line after the debts; Footnote is one small
        line after them.
      </p>

      <div className={openPreview === 'paymentLayout' ? 'is-open' : ''}>
        <div className="settings-row">
          <button type="button" className="settings-row-label-btn" onClick={() => toggleLabel('paymentLayout')}>
            Record a payment layout
            <ChevronIcon size={14} className="settings-row-chevron" />
          </button>
        </div>
        <div className="tab-row">
          {PAYMENT_FORM_LAYOUT_OPTIONS.map((l) => (
            <button
              key={l}
              type="button"
              className={`tab ${groupPrefs.paymentFormLayout === l ? 'active' : ''}`}
              onClick={() => {
                updateGroupPref({ paymentFormLayout: l })
                setOpenPreview('paymentLayout')
              }}
              aria-pressed={groupPrefs.paymentFormLayout === l}
            >
              {PAYMENT_FORM_LAYOUT_LABELS[l]}
            </button>
          ))}
        </div>
        <div className="xwrap">
          <div className="xinner">
            <div className="settings-preview-box">
              <p className="settings-preview-eyebrow">Preview</p>
              <PaymentLayoutPreview layout={groupPrefs.paymentFormLayout} />
            </div>
          </div>
        </div>
      </div>
      <p className="muted">
        Dropdowns pick "Who paid" and "Paid to" from a plain list; Avatars pick each by tapping their
        own avatar circle instead, same as "Split with" on a bill.
      </p>

      <div className={openPreview === 'itemCategories' ? 'is-open' : ''}>
        <div className="settings-row">
          <button type="button" className="settings-row-label-btn" onClick={() => toggleLabel('itemCategories')}>
            Item categories on a bill
            <ChevronIcon size={14} className="settings-row-chevron" />
          </button>
        </div>
        <div className="tab-row">
          {ITEM_CATEGORY_DISPLAY_OPTIONS.map((o) => (
            <button
              key={o}
              type="button"
              className={`tab ${groupPrefs.itemCategoryDisplay === o ? 'active' : ''}`}
              onClick={() => {
                updateGroupPref({ itemCategoryDisplay: o })
                setOpenPreview('itemCategories')
              }}
              aria-pressed={groupPrefs.itemCategoryDisplay === o}
            >
              {ITEM_CATEGORY_DISPLAY_LABELS[o]}
            </button>
          ))}
        </div>
        <div className="xwrap">
          <div className="xinner">
            <div className="settings-preview-box">
              <p className="settings-preview-eyebrow">Preview</p>
              <ItemCategoriesPreview display={groupPrefs.itemCategoryDisplay} format={format} />
            </div>
          </div>
        </div>
      </div>
      <p className="muted">
        Under each item shows every item's category on a small line beneath it, in receipt order.
        Grouped lists the items under one heading per category, with what each category came to.
      </p>
    </>
  )
}

// A bill's item list in miniature — the same .item-row/.item-row-head/
// .item-row-category/.item-group-head markup BillView and ItemRow render,
// as plain (non-interactive) elements. Three made-up items across two
// default categories, so grouping has something to group and each
// category's subtotal shows.
function ItemCategoriesPreview({ display, format }) {
  const items = [
    { name: 'Milk', price: 1.29, category: PREVIEW_GROCERIES },
    { name: 'Dish soap', price: 2.15, category: PREVIEW_HOUSEHOLD },
    { name: 'Pasta', price: 2.58, category: PREVIEW_GROCERIES },
  ]
  const row = (it, withCategory) => (
    <div key={it.name} className="item-row">
      <div className="item-row-head-shell">
        <div className="item-row-head">
          <span className="item-row-main">
            <span className="item-row-name-line">
              <span className="item-name">{it.name}</span>
            </span>
            {withCategory && (
              <span className="item-row-category">
                <span className="category-dot" style={{ background: categoryColor(it.category.color) }} />
                {it.category.name}
              </span>
            )}
          </span>
          <span className="item-dots" aria-hidden="true" />
          <span className="item-price mono">{format(it.price)}</span>
        </div>
      </div>
    </div>
  )
  if (display === 'grouped') {
    const groups = [PREVIEW_GROCERIES, PREVIEW_HOUSEHOLD].map((category) => {
      const its = items.filter((it) => it.category === category)
      return { category, items: its, total: its.reduce((sum, it) => sum + it.price, 0) }
    })
    return (
      <div className="settings-preview-items">
        {groups.map((g) => (
          <div key={g.category.name}>
            <div className="item-group-head">
              <span className="category-dot" style={{ background: categoryColor(g.category.color) }} />
              {g.category.name}
              <span className="item-group-total mono">{format(g.total)}</span>
            </div>
            {g.items.map((it) => row(it, false))}
          </div>
        ))}
      </div>
    )
  }
  return <div className="settings-preview-items">{items.map((it) => row(it, true))}</div>
}

// "Batman"/"Robin" rather than a real member's name, for the same reason
// every other preview here uses obviously-fake data — this is a demo of
// the setting, never anything that could be mistaken for this account's
// own balance. Two lines, one each way, so both colors
// (balance-negative/balance-positive) show regardless of which one this
// account would actually see more often.
function BalanceLinePreview({ on, format }) {
  return (
    <>
      <p className={`balance-line ${on ? 'balance-negative' : ''}`}>
        You owe <strong>Batman</strong>{' '}
        <span className={`mono ${on ? '' : 'balance-negative'}`}>{format(1.41)}</span>
      </p>
      <p className={`balance-line ${on ? 'balance-positive' : ''}`}>
        <strong>Robin</strong> owes you{' '}
        <span className={`mono ${on ? '' : 'balance-positive'}`}>{format(26.9)}</span>
      </p>
    </>
  )
}

// The same three made-up debts in every layout, so switching between them
// shows only what the setting changes: one each way, netting to "owed".
function NetBalancePreview({ layout, highlight, format }) {
  const lines = [
    { name: 'Robin', amount: 26.9, iOwe: false },
    { name: 'Alfred', amount: 8.4, iOwe: false },
    { name: 'Batman', amount: 1.41, iOwe: true },
  ]
  const net = Math.round(lines.reduce((sum, l) => sum + (l.iOwe ? -l.amount : l.amount), 0) * 100) / 100
  return (
    <div className="balance-summary">
      {layout === 'top' && <NetBalanceLine net={net} layout="top" highlight={highlight} />}
      {lines.map((l) => {
        const colorClass = l.iOwe ? 'balance-negative' : 'balance-positive'
        return (
          <p key={l.name} className={`balance-line ${highlight ? colorClass : ''}`}>
            {l.iOwe ? (
              <>
                You owe <strong>{l.name}</strong>{' '}
              </>
            ) : (
              <>
                <strong>{l.name}</strong> owes you{' '}
              </>
            )}
            <span className={`mono ${highlight ? '' : colorClass}`}>{format(l.amount)}</span>
          </p>
        )
      })}
      {(layout === 'total' || layout === 'note') && <NetBalanceLine net={net} layout={layout} highlight={highlight} />}
    </div>
  )
}

// Same real .card-list-item/.bill-amount-* markup a bill row renders with
// — just two standing examples instead of this group's actual bills, one
// lent (green) and one borrowed (red) so both colors show up regardless
// of which way this account usually leans.
function LentBorrowedPreview({ on, format }) {
  const bills = [
    { title: 'Dinner at Luigi’s', total: 42, net: 14 },
    { title: 'Movie night', total: 18.5, net: -9.25 },
  ]
  return (
    <ul className="card-list">
      {bills.map((b) => (
        <li key={b.title}>
          <div className="card-list-item">
            <span className="card-list-item-main">
              <span className="card-list-item-title">{b.title}</span>
            </span>
            <span className="bill-amount-block">
              <span className="mono bill-amount-total">{format(b.total)}</span>
              {on &&
                (b.net < 0 ? (
                  <span className="bill-amount-status balance-negative">You borrowed <span className="balance-amount">{format(-b.net)}</span></span>
                ) : (
                  <span className="bill-amount-status balance-positive">You lent <span className="balance-amount">{format(b.net)}</span></span>
                ))}
            </span>
          </div>
        </li>
      ))}
    </ul>
  )
}

// The same row for a bill you're not part of, as GroupBillList draws it.
function UninvolvedBillPreview({ display, showStatus, format }) {
  return (
    <div className="card-list-item">
      <span className="card-list-item-main">
        <span className="card-list-item-title">Concert tickets</span>
      </span>
      <span className="bill-amount-block">
        <span className="mono bill-amount-total is-uninvolved">{display === 'amount' ? format(124) : '–'}</span>
        {showStatus && <span className="bill-amount-status bill-amount-status-neutral">You are not involved</span>}
      </span>
    </div>
  )
}

// Mirrors RecordPayment.jsx's own two field layouts exactly (down to the
// .detail-row-label/.avatar-lg classes) — non-interactive since this is
// only ever showing what picking looks like, never actually picking
// anyone. Plain <span>s rather than real (disabled) <button>s for the
// avatar circles specifically: .avatar:disabled dims to 30% opacity,
// which would wash out the .active one's real accent-green fill along
// with the inactive ones instead of showing the two apart the way the
// real picker does.
function PaymentLayoutPreview({ layout }) {
  if (layout === 'avatars') {
    return (
      <>
        <span className="detail-row-label">Who paid</span>
        <div className="avatar-row">
          <span className="avatar avatar-lg active">A</span>
          <span className="avatar avatar-lg">B</span>
        </div>
        <span className="detail-row-label">Paid to</span>
        <div className="avatar-row">
          <span className="avatar avatar-lg">A</span>
          <span className="avatar avatar-lg active">B</span>
        </div>
      </>
    )
  }
  return (
    <>
      <label>
        Who paid
        <select disabled defaultValue="Alice">
          <option>Alice</option>
        </select>
      </label>
      <label>
        Paid to
        <select disabled defaultValue="Bob">
          <option>Bob</option>
        </select>
      </label>
    </>
  )
}

// A compact stand-in for Your Stats, not the real page reduced in size —
// TimeRangeSelector's own tabs/‹›-navigation don't shrink to fit inside a
// settings row, and none of that is what this setting actually changes
// anyway. Two .stats-summary.is-slim tiles stand in for "the rest of the
// page" (real class, so it never looks like an invented component), and
// the Budgets block itself is the one piece of real content that
// actually moves — one category under budget, one over, so both
// .stats-bar-fill states (the plain accent fill and the over-budget
// warn one) show up the same way the real Budgets section on Your Stats
// would use them, just at a width that reliably fits inside a settings
// row on a phone rather than reusing .stats-bar-row's own fixed label/
// value column widths (tuned for the full-width Stats page, not a
// nested preview).
function BudgetsPositionPreview({ position, format }) {
  const rest = (
    <div className="stats-summary is-slim">
      <div className="stats-summary-item">
        <span className="stats-summary-value mono">{format(248.3)}</span>
        <span className="muted">your share</span>
      </div>
      <div className="stats-summary-item">
        <span className="stats-summary-value mono balance-positive">+{format(42)}</span>
        <span className="muted">balance</span>
      </div>
    </div>
  )
  const budgets = (
    <div className="settings-preview-budgets-block">
      <p className="settings-preview-budgets-title">Budgets</p>
      <div className="settings-preview-budget-row">
        <span className="settings-preview-budget-label">
          <span className="category-dot" style={{ background: categoryColor(PREVIEW_GROCERIES.color) }} />
          {PREVIEW_GROCERIES.name}
        </span>
        <div className="settings-preview-budget-track">
          <div className="settings-preview-budget-fill" style={{ width: '72%', background: categoryColor(PREVIEW_GROCERIES.color) }} />
        </div>
        <span className="mono settings-preview-budget-value">
          {format(180)} / {format(250)}
        </span>
      </div>
      <div className="settings-preview-budget-row">
        <span className="settings-preview-budget-label">
          <span className="category-dot" style={{ background: categoryColor(PREVIEW_TRANSPORT.color) }} />
          {PREVIEW_TRANSPORT.name}
        </span>
        <div className="settings-preview-budget-track">
          <div className="settings-preview-budget-fill over-budget" style={{ width: '100%' }} />
        </div>
        <span className="mono settings-preview-budget-value balance-negative">
          {format(96)} / {format(80)}
        </span>
      </div>
    </div>
  )

  if (position === 'hidden') {
    return (
      <div className="settings-preview-stats-mock">
        {rest}
        <p className="settings-preview-empty-note">Not shown on the stats pages at all.</p>
      </div>
    )
  }

  return (
    <div className="settings-preview-stats-mock">
      {position === 'top' ? budgets : null}
      {rest}
      {position === 'bottom' ? budgets : null}
    </div>
  )
}
