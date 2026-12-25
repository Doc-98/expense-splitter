import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { centreOf, useInk } from '../context/InkContext'
import { formatMoney } from '../lib/currency'
import { categoryColor } from '../lib/categoryPalette'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { buildMonthStory, isMonthKey, lastMonthKey, monthName } from '../lib/monthStory'
import { useOnlineStatus } from '../lib/onlineStatus'
import { fetchPriceRows, findPriceChange } from '../lib/priceChange'
import { deviceTimeZone, fetchAccountStats } from '../lib/statsApi'
import { accountStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { rememberStorySeen } from '../lib/storySeen'
import { useSafeBack } from '../lib/useSafeBack'
import RollingAmount from '../components/RollingAmount'
import EmptyState from '../components/EmptyState'
import { PieChartIcon } from '../components/icons'

// "Your month": a month told in a few full-screen pages you tap through.
// Private, and read-only: the same figures as Your stats, your own share
// throughout. The right side of the screen goes on and the left third goes
// back; so do the arrow keys, and Escape closes it.
export default function MonthStory() {
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const [params] = useSearchParams()
  const asked = params.get('m')
  const month = isMonthKey(asked) ? asked : lastMonthKey()
  const [timeZone] = useState(deviceTimeZone)
  const close = useSafeBack('/stats')

  const [payload, setPayload] = useState(() => accountStatsPayloadCache.get(statsCacheKey(user.id, timeZone))?.payload ?? null)
  const [error, setError] = useState(null)
  useEffect(() => {
    if (!isOnline) return
    let gone = false
    fetchAccountStats(supabase, timeZone).then(
      (data) => !gone && setPayload(data),
      (err) => !gone && setError(loadErrorMessage(err))
    )
    return () => {
      gone = true
    }
  }, [isOnline, timeZone])

  const story = useMemo(() => payload && buildMonthStory(payload, month), [payload, month])

  // An extra page if it's there in time; the story never waits for it.
  const [price, setPrice] = useState(null)
  // As text, so the same groups arriving again don't ask again.
  const mine = story
    ? JSON.stringify(
        payload.groups
          .filter((g) => g.member_id && (g.currency_code || 'EUR') === story.currency)
          .map((g) => ({ id: g.id, member_id: g.member_id }))
      )
    : null
  useEffect(() => {
    if (!mine || !isOnline) return
    let gone = false
    fetchPriceRows(JSON.parse(mine), month).then(
      (rows) => !gone && setPrice({ month, found: findPriceChange(rows, month) }),
      () => {}
    )
    return () => {
      gone = true
    }
  }, [mine, month, isOnline])

  useEffect(() => {
    // Not a month still going on, or its own story would never be offered.
    if (story && !story.ongoing) rememberStorySeen(month)
  }, [story, month])

  if (story) return <Story key={month} story={story} price={price?.month === month ? price.found : null} onClose={close} />
  return (
    <div className="story is-paper">
      <CloseButton onClose={close} />
      <div className="story-page">
        {error || (!payload && !isOnline) ? (
          <p className="status-error">{error || "You're offline and your stats aren't saved on this device yet."}</p>
        ) : payload ? (
          <EmptyState icon={PieChartIcon} title={`Nothing spent in ${monthName(month)}`}>
            Months with bills in them get a story here.
          </EmptyState>
        ) : (
          <p className="muted" role="status">
            Putting your month together…
          </p>
        )}
      </div>
    </div>
  )
}

function CloseButton({ onClose }) {
  return (
    <button type="button" className="story-close" aria-label="Close" onClick={onClose}>
      <span aria-hidden="true">&times;</span>
    </button>
  )
}

const TONES = { opening: 'accent', share: 'paper', categories: 'tint', price: 'warn', summary: 'accent' }

function Story({ story, price, onClose }) {
  const { covering, spill } = useInk()
  const pages = useMemo(
    () => ['opening', 'share', story.hasCategories && 'categories', price && 'price', 'summary'].filter(Boolean),
    [story.hasCategories, price]
  )
  // By name, so the price page turning up late never moves you.
  const [page, setPage] = useState('opening')
  const index = Math.max(0, pages.indexOf(page))

  const turn = useCallback(
    (to, from) => {
      const next = pages[to]
      if (!next || covering) return
      if (!from) setPage(next)
      else spill({ from, tone: TONES[next], stay: true, onCovered: () => setPage(next) })
    },
    [pages, covering, spill]
  )
  // The ink comes out of where the screen was tapped. A click made with the
  // keyboard has no such place, and turns the page at once.
  const tapped = (event) => (event.detail > 0 ? { x: event.clientX, y: event.clientY } : null)

  useEffect(() => {
    function onKey(event) {
      if (event.key === 'ArrowRight') turn(index + 1)
      else if (event.key === 'ArrowLeft') turn(index - 1)
      else if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [turn, index, onClose])

  const last = index === pages.length - 1
  const money = (amount) => formatMoney(amount, story.currency)
  return (
    <div className={`story is-${TONES[page]}`}>
      <div className="story-progress" aria-hidden="true">
        {pages.map((name, i) => (
          <span key={name} className={i <= index ? 'is-done' : ''} />
        ))}
      </div>
      <CloseButton onClose={onClose} />
      {/* The whole screen turns the page; both sit under the page's own
          buttons and over its text. */}
      {index > 0 && (
        <button type="button" className="story-turn is-back" aria-label="Previous page" onClick={(e) => turn(index - 1, tapped(e))} />
      )}
      {!last && (
        <button type="button" className={`story-turn is-on ${index === 0 ? 'is-only' : ''}`} aria-label="Next page" onClick={(e) => turn(index + 1, tapped(e))} />
      )}
      {/* The live region itself stays put: a new one wouldn't be read out. */}
      <div className="story-live" aria-live="polite">
      <section key={page} className="story-page" aria-label={`Page ${index + 1} of ${pages.length}`}>
        {page === 'opening' && <Opening story={story} />}
        {page === 'share' && <Share story={story} money={money} />}
        {page === 'categories' && <Categories story={story} money={money} />}
        {page === 'price' && price && <Price price={price} money={money} />}
        {page === 'summary' && (
          <Summary story={story} money={money} onAgain={(e) => turn(0, centreOf(e.currentTarget))} onClose={onClose} />
        )}
      </section>
      </div>
    </div>
  )
}

function Opening({ story }) {
  return (
    <>
      <h1 className="story-title is-big">Your {story.name}</h1>
      <p className="story-text">{story.ongoing ? 'So far, in a few pages.' : 'In a few pages.'} Only you can see this.</p>
      <p className="story-hint">Tap to go on</p>
    </>
  )
}

function Share({ story, money }) {
  const most = Math.max(...story.months.map((m) => m.amount), 0.01)
  const { change } = story
  return (
    <>
      <h1 className="story-title">{story.ongoing ? 'Your share so far' : 'Your share came to'}</h1>
      <RollingAmount className="mono story-amount" name={`story-${story.month}`} text={money(story.share)} />
      {story.months.length > 1 && (
        <ol className="story-bars">
          {story.months.map((m, i) => (
            <li key={m.key} className={m.key === story.month ? 'is-current' : ''} style={{ '--rise-order': i }}>
              <span className="visually-hidden">{money(m.amount)} in</span>
              <span className="story-bar" aria-hidden="true">
                <i style={{ height: `${Math.max(1.5, (m.amount / most) * 100)}%` }} />
              </span>
              <span className="story-bar-label">{m.label}</span>
            </li>
          ))}
        </ol>
      )}
      {change && (
        <p className="story-text">
          {change.percent === 0
            ? `About the same as ${change.than}`
            : `${Math.abs(change.percent)}% ${change.percent > 0 ? 'more' : 'less'} than ${change.than}`}
        </p>
      )}
    </>
  )
}

function Categories({ story, money }) {
  const most = story.categories[0].amount
  return (
    <>
      <h1 className="story-title">Where it went</h1>
      <ol className="story-categories">
        {story.categories.map((c, i) => (
          <li key={c.key} style={{ '--rise-order': i }}>
            <span className="story-category-line">
              <span>{c.name}</span> <span className="mono">{money(c.amount)}</span>
            </span>
            <span className="story-category-bar" aria-hidden="true">
              <i style={{ width: `${(c.amount / most) * 100}%`, background: categoryColor(c.color) }} />
            </span>
          </li>
        ))}
      </ol>
    </>
  )
}

function Price({ price, money }) {
  const up = price.percent > 0
  return (
    <>
      <h1 className="story-title">
        {price.name} went {up ? 'up' : 'down'} {Math.abs(price.percent)}%
      </h1>
      <svg className="story-step" viewBox="0 0 300 120" aria-hidden="true">
        <path pathLength="1" d={up ? 'M10 95H150V25H290' : 'M10 25H150V95H290'} />
      </svg>
      <p className="story-text">
        It used to be <span className="mono">{money(price.from)}</span>. The last one was{' '}
        <span className="mono">{money(price.to)}</span>.
      </p>
    </>
  )
}

function Summary({ story, money, onAgain, onClose }) {
  const top = story.categories.find((c) => c.key !== 'uncategorized')
  const rows = [
    ['Your share', money(story.share)],
    ['You fronted', money(story.fronted)],
    top && ['Most on', top.name],
    ['Days with spending', story.days],
    ...story.others.map((o) => [`Your share in ${o.code}`, formatMoney(o.share, o.code)]),
  ].filter(Boolean)
  return (
    <>
      <div className="receipt-tape story-receipt">
        <h1 className="story-title">
          {story.name}
          {story.ongoing && ', so far'}
        </h1>
        <dl>
          {rows.map(([label, value], i) => (
            <div key={label} style={{ '--rise-order': i }}>
              <dt>{label}</dt>
              <dd className="mono">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="story-actions">
        <button type="button" className="btn-secondary" onClick={onAgain}>
          Watch it again
        </button>
        <button type="button" className="btn-secondary" onClick={onClose}>
          Done
        </button>
      </div>
    </>
  )
}
