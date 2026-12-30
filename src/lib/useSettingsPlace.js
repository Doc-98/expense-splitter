import { useCallback, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

// Which section of a settings page is open, from `?section=<id>`: a link can
// open one, and a refresh keeps it. Nothing, or something unknown, is the page
// itself (null).
//
// `stacked`: sections open on top of the page, so each one is a step in the
// history and the phone's own back closes it. Otherwise they're tabs, and
// switching takes the same place. `parents` has the ones that open from
// another section, which are always a step on; `aliases` are the names
// sections used to have, for links from before.
export function useSettingsPlace({ ids, aliases = {}, parents = {}, stacked }) {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const asked = params.get('section')
  const named = Object.hasOwn(aliases, asked) ? aliases[asked] : asked
  const activeId = ids.includes(named) ? named : null
  const parent = parents[activeId] ?? null
  // Opened from the page or section it belongs to, so that's one step back.
  const cameFrom = location.state?.sectionFrom
  const wasOpened = cameFrom !== undefined && cameFrom === parent

  // How many steps back the page itself is, when that's where it began.
  const steps = location.state?.sectionSteps

  // Where the page itself was opened from (GroupSettings.jsx) is still true.
  const stays = { ...location.state, sectionFrom: undefined, sectionSteps: undefined }

  const go = useCallback(
    (id, options) =>
      setParams((prev) => {
        const next = new URLSearchParams(prev)
        if (id) next.set('section', id)
        else next.delete('section')
        return next
      }, options),
    [setParams]
  )
  // As tabs, still on top of the page if that's where the first one opened.
  const inPlace = { replace: true, state: cameFrom === null ? location.state : stays }
  // From a page inside a section to another section: a step back first, or that
  // section would stay behind in the history.
  const next = useRef(null)
  useLayoutEffect(() => {
    if (next.current === null) return
    const id = next.current
    next.current = null
    go(id, inPlace)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key])
  const open = (id) => {
    if (id === activeId) return
    if (!stacked && parent !== null && wasOpened && parents[id] !== activeId) {
      const waiting = next.current !== null
      next.current = id
      if (!waiting) navigate(-1)
      return
    }
    if (stacked || parents[id] === activeId)
      go(id, { state: { sectionFrom: activeId, sectionSteps: activeId === null ? 1 : steps && steps + 1 } })
    else go(id, inPlace)
  }
  const close = () => {
    if (wasOpened) navigate(-1)
    else go(parent, { replace: true, state: stays })
  }
  // All the way, also from a section inside another.
  const leave = () => {
    if (steps) navigate(-steps)
    else go(null, { replace: true, state: stays })
  }
  // Once sections open on top of the page, the one that's open gets the page
  // under it, to go back to.
  const putOnPage = () => {
    if (cameFrom === null) return
    go(null, { replace: true, state: stays })
    go(activeId, { state: { sectionFrom: null, sectionSteps: 1 } })
  }
  // Another one in the same place, a step back still being the same.
  const replace = (id) => go(id, { replace: true, state: location.state })
  return { activeId, parent, wasOpened, open, close, leave, putOnPage, replace }
}
