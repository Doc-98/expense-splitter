import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '../lib/reducedMotion'
import BackButton from './BackButton'
import Drawer from './Drawer'
import { Cap, Card, Leads } from './SettingsParts'
import { BackArrowIcon, ChevronIcon, CloseIcon } from './icons'

// What both settings pages stand in, laid out one of three ways
// (lib/settingsLook.js):
//   list: an overview, each section a page of its own.
//   strip: a row of names on top, the section under it.
//   tiles: small pictures, each opening a drawer.
// The sections themselves are the same in all three.
//
//   sections   [{ id, label, Icon, status, tone, fly }] what's offered
//   subpages   the same, for those that open from another section
//   place      from useSettingsPlace
//   homeId     the section the strip starts on, and the card on top of the others
//   hero       { picture, name, status } of that card
//   cards      the overview: [{ title, ids, last }] or [{ content }]
//   tiles      the tiles: [{ id, picture, wide }] or [{ content }]
//   back       props for the page's own back button
//   aside      what the strip's header has on the right
//   children   (id) => the section
export default function SettingsShell({ look, ...page }) {
  const Look = { list: ListLook, strip: StripLook, tiles: TilesLook }[look]
  return <Look {...page} />
}

const rises = (order) => ({ className: 'set-rise', style: { '--order': order } })

function Header({ back, title, aside, headingRef }) {
  return (
    <header className="page-header">
      {back}
      <h1 ref={headingRef} tabIndex={-1}>
        {title}
      </h1>
      {aside}
    </header>
  )
}

function CloseButton({ onClick }) {
  return (
    <button type="button" className="icon-btn" onClick={onClick} aria-label="Back" title="Back">
      <BackArrowIcon />
    </button>
  )
}

function Hero({ id, hero, tone = '', onOpen }) {
  return (
    <button type="button" className={`set-card set-hero ${tone}`} data-section={id} onClick={() => onOpen(id)}>
      {hero.picture}
      <span className="set-words">
        <span className="set-hero-name">{hero.name}</span>
        <span className="set-sub">{hero.status}</span>
      </span>
      {!tone && <ChevronIcon size={16} className="set-go" aria-hidden="true" />}
    </button>
  )
}

const depthOf = ({ activeId, parent }) => (activeId === null ? 0 : parent === null ? 1 : 2)

// Which way what's on screen came, 'on' for further in, 'back' for back out,
// and from which section (null: the page itself). '' for what the page opened
// with.
function useWay(place) {
  const depth = depthOf(place)
  const [seen, setSeen] = useState({ id: place.activeId, depth, way: '', from: null })
  if (seen.id === place.activeId) return seen
  const next = { id: place.activeId, depth, way: depth < seen.depth ? 'back' : 'on', from: seen.id }
  setSeen(next)
  return next
}

function ListLook({ title, sections, subpages = [], place, homeId, hero, cards, back, children }) {
  const { activeId, parent, wasOpened, open, close } = place
  const { way, from } = useWay(place)
  const headingRef = useRef(null)
  const viewRef = useRef(null)
  const shown = useRef(activeId)
  const leftAt = useRef(0)
  const byId = new Map([...sections, ...subpages].map((section) => [section.id, section]))

  function openFrom(id) {
    if (activeId === null) leftAt.current = window.scrollY
    open(id)
  }

  // A section starts at its top, and going back finds the overview where it was.
  useLayoutEffect(() => {
    if (shown.current === activeId) return
    shown.current = activeId
    window.scrollTo(0, activeId === null ? leftAt.current : 0)
    // The line that was tapped is gone, and the focus with it.
    if (document.activeElement !== document.body) return
    const line = way === 'back' && [...viewRef.current.querySelectorAll('[data-section]')].find((l) => l.dataset.section === from)
    ;(line || headingRef.current).focus({ preventScroll: true })
  }, [activeId, way, from])

  if (activeId !== null)
    return (
      <div className={`set-view ${way && `is-${way}`}`} key={activeId} ref={viewRef}>
        <Header
          back={wasOpened || parent ? <CloseButton onClick={close} /> : <BackButton {...back} />}
          title={byId.get(activeId).label}
          headingRef={headingRef}
        />
        {children(activeId, openFrom)}
      </div>
    )

  return (
    <div className={`set-view ${way && `is-${way}`}`} key="overview" ref={viewRef}>
      <Header back={<BackButton {...back} />} title={title} headingRef={headingRef} />
      <div className={way ? '' : 'set-first'}>
        <div {...rises(0)}>
          <Hero id={homeId} hero={hero} onOpen={openFrom} />
        </div>
        {cards.map((card, i) => (
          <div key={card.title ?? i} {...rises(2 * i + 2)}>
            {card.title && <Cap>{card.title}</Cap>}
            <Card className={card.title ? '' : 'is-apart'}>
              {card.ids
                ?.filter((id) => byId.has(id))
                .map((id) => {
                  const { label, Icon, status, tone } = byId.get(id)
                  return (
                    <Leads
                      key={id}
                      Icon={Icon}
                      tone={tone}
                      label={label}
                      hint={status}
                      data-section={id}
                      onClick={() => openFrom(id)}
                    />
                  )
                })}
              {card.content}
            </Card>
          </div>
        ))}
      </div>
    </div>
  )
}

// Moves the pill under the tab that's on, and brings that tab to the middle.
function useGlide(activeId) {
  const stripRef = useRef(null)
  const glideRef = useRef(null)
  const place = useCallback((glides) => {
    const strip = stripRef.current
    const glide = glideRef.current
    const tab = strip?.querySelector('[aria-current]')
    if (!tab) return
    glide.classList.toggle('is-still', !glides)
    glide.style.width = `${tab.offsetWidth}px`
    glide.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`
    strip.scrollTo?.({
      left: tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2,
      behavior: glides && !prefersReducedMotion() ? 'smooth' : 'auto',
    })
  }, [])
  const started = useRef(false)
  useLayoutEffect(() => {
    place(started.current)
    started.current = true
  }, [activeId, place])
  // The names change width once their font is there, or the window is resized.
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const watching = new ResizeObserver(() => place(false))
    for (const tab of stripRef.current.querySelectorAll('button')) watching.observe(tab)
    watching.observe(stripRef.current)
    return () => watching.disconnect()
  }, [place])
  return { stripRef, glideRef }
}

const SWIPE_PX = 60
// Where the phone's own back starts.
const EDGE_PX = 24

const scrollsSideways = (element) => {
  if (element.scrollWidth <= element.clientWidth) return false
  const { overflowX } = getComputedStyle(element)
  return overflowX === 'auto' || overflowX === 'scroll'
}
// Swiping on these means something else.
function takesSwipes(target, within) {
  for (let el = target; el && el !== within; el = el.parentElement)
    if (el.matches('input, select, textarea, [role="dialog"], .sheet-backdrop, [data-own-swipe]') || scrollsSideways(el)) return true
  return false
}

function useSwipes(onSwipe) {
  const start = useRef(null)
  return {
    onTouchStart(e) {
      const [touch] = e.touches
      const { clientX: x, clientY: y } = touch
      const atEdge = x < EDGE_PX || x > window.innerWidth - EDGE_PX
      start.current = e.touches.length > 1 || atEdge || takesSwipes(e.target, e.currentTarget) ? null : { x, y }
    },
    onTouchEnd(e) {
      if (!start.current) return
      const [touch] = e.changedTouches
      const across = touch.clientX - start.current.x
      const down = touch.clientY - start.current.y
      start.current = null
      if (Math.abs(across) > SWIPE_PX && Math.abs(across) > 1.5 * Math.abs(down)) onSwipe(across < 0 ? 1 : -1)
    },
    onTouchCancel() {
      start.current = null
    },
  }
}

function StripLook({ heading, title, sections, subpages = [], place, homeId, back, aside, children }) {
  const shownId = place.activeId ?? homeId
  const tabId = place.parent ?? shownId
  const at = sections.findIndex((section) => section.id === tabId)
  const { stripRef, glideRef } = useGlide(tabId)
  const topRef = useRef(null)

  const [seen, setSeen] = useState({ id: shownId, at, deep: Boolean(place.parent), way: '' })
  let way = seen.way
  if (seen.id !== shownId) {
    const deep = Boolean(place.parent)
    const further = seen.at === at ? deep : at > seen.at
    way = further ? 'on' : 'back'
    setSeen({ id: shownId, at, deep, way })
  }

  // Under the strip again, when the last one was scrolled.
  const shown = useRef(shownId)
  const innerRef = useRef(null)
  useLayoutEffect(() => {
    if (shown.current === shownId) return
    shown.current = shownId
    const top = topRef.current.getBoundingClientRect().top
    if (top < 0) window.scrollTo(0, window.scrollY + top)
    if (document.activeElement === document.body) innerRef.current?.focus({ preventScroll: true })
  }, [shownId])

  const swipes = useSwipes((step) => {
    const next = sections[at + step]
    if (next) place.open(next.id)
  })
  const subpage = place.parent && subpages.find((section) => section.id === shownId)

  return (
    <>
      <Header back={<BackButton {...back} />} title={heading ?? title} aside={aside} />
      <div ref={topRef} />
      <nav className="set-strip" aria-label={title} ref={stripRef}>
        <span className="set-glide" aria-hidden="true" ref={glideRef} />
        {sections.map(({ id, label, Icon, fly }) => (
          <button
            key={id}
            type="button"
            aria-current={id === tabId ? 'page' : undefined}
            onClick={() => (id === tabId && place.parent ? place.close() : place.open(id))}
          >
            <Icon size={18} data-fly={fly} />
            {label}
          </button>
        ))}
      </nav>
      <div className="set-swipes" {...swipes}>
        <div className={`set-under-strip ${way && `is-${way}`}`} key={shownId}>
          {subpage && (
            <div className="set-inner-head">
              <CloseButton onClick={place.close} />
              <h2 ref={innerRef} tabIndex={-1}>
                {subpage.label}
              </h2>
            </div>
          )}
          {children(shownId, place.open)}
        </div>
      </div>
    </>
  )
}

function TilesLook({ title, sections, subpages = [], place, homeId, hero, tiles, back, children }) {
  const { activeId, parent, open, close, leave } = place
  const { way, from } = useWay(place)
  const byId = new Map([...sections, ...subpages].map((section) => [section.id, section]))
  // Still there on its way down, after the phone's own back closed it. `gone`
  // once it's down, though the address may be a moment behind.
  const [held, setHeld] = useState({ id: activeId, gone: false })
  if (activeId !== null && held.id !== activeId) setHeld({ id: activeId, gone: false })
  if (activeId === null && held.gone) setHeld({ id: null, gone: false })
  const inDrawer = held.gone ? null : (activeId ?? held.id)
  const drawerRef = useRef(null)
  useLayoutEffect(() => {
    const drawer = drawerRef.current?.closest('.drawer')
    drawer?.scrollTo?.(0, 0)
    // What was tapped to get further in is gone, and the focus with it.
    if (document.activeElement === document.body) drawer?.focus({ preventScroll: true })
  }, [inDrawer])

  // Closed from inside a section that opened from another: both at once.
  function closed() {
    setHeld({ id: activeId, gone: true })
    if (activeId !== null) leave()
  }

  return (
    <>
      <Header back={<BackButton {...back} />} title={title} />
      <div className="set-tiles set-first">
        <div {...rises(0)} data-wide>
          <Hero id={homeId} hero={hero} tone="is-tile" onOpen={open} />
        </div>
        {tiles
          .filter((tile) => tile.content || byId.has(tile.id))
          .map((tile, i) => {
            if (tile.content)
              return (
                <div key={`content-${i}`} {...rises(i + 1)} data-wide>
                  <Card>{tile.content}</Card>
                </div>
              )
            const { label, status } = byId.get(tile.id)
            return (
              <div key={tile.id} {...rises(i + 1)} data-wide={tile.wide || undefined}>
                <button type="button" className="set-card set-tile" data-section={tile.id} onClick={() => open(tile.id)}>
                  <span className="set-tile-picture" aria-hidden="true">
                    {tile.picture}
                  </span>
                  <span className="set-tile-name">{label}</span>
                  <span className="set-sub">{status}</span>
                </button>
              </div>
            )
          })}
      </div>
      {inDrawer && (
        <Drawer
          title={byId.get(inDrawer)?.label ?? ''}
          aside={(closeDrawer) => (
            <>
              {activeId && parent && <CloseButton onClick={close} />}
              <button type="button" className="icon-btn set-close" onClick={closeDrawer} aria-label="Close" title="Close">
                <CloseIcon />
              </button>
            </>
          )}
          className="set-drawer"
          done={activeId === null}
          onClose={closed}
        >
          {() => (
            <div ref={drawerRef} key={inDrawer} className={`set-in-drawer ${from && activeId ? `is-${way}` : ''}`}>
              {children(inDrawer, open)}
            </div>
          )}
        </Drawer>
      )}
    </>
  )
}
