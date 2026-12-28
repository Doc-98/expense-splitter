import { Link } from 'react-router-dom'
import { closePage, growsOn } from '../lib/pageGrowth'
import { useStepBack } from '../lib/pageTrail'
import { BackArrowIcon } from './icons'

// The single "go back" control every page's header uses, replacing what
// used to be 14 separate "← Back"/"← Groups" text links. A `to` prop is the
// page it leads to (most pages): a real step back when that page is behind
// this one (pageTrail.js), and still a link, for a new tab. Omit it and pass
// `onClick` instead for a page that goes back to wherever the browser
// history actually came from (useSafeBack.js: navigate(-1), same as the
// back button itself would do, or a fixed fallback when the page was
// opened directly and there's no history to go back to). With both, the
// link's own click goes through `onClick` first. `page` plays the way the
// page opened backwards (pageGrowth.js; a key of pageChunks.js). `label`
// defaults to the generic "Back" but a few callers (GroupView,
// AccountStats — both go to a named destination, not "whatever's one
// level up") pass something more specific, same idea as
// the Share/Stats/Settings icons' own aria-labels.
export default function BackButton({ to, ...rest }) {
  return to ? <BackLink to={to} {...rest} /> : <BackAction {...rest} />
}

const opensElsewhere = (event) => event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey

function BackLink({ to, onClick, page, label = 'Back' }) {
  const stepBack = useStepBack()

  function goBack(event) {
    onClick?.(event)
    if (event.defaultPrevented || opensElsewhere(event)) return
    const moves = page && growsOn(event)
    event.preventDefault()
    if (moves) closePage(page, () => stepBack(to))
    else stepBack(to)
  }
  return (
    <Link to={to} onClick={goBack} className="icon-btn" aria-label={label} title={label}>
      <BackArrowIcon />
    </Link>
  )
}

function BackAction({ onClick, page, label = 'Back' }) {
  const goBack = (event) => (page && growsOn(event) ? closePage(page, onClick) : onClick(event))
  return (
    <button type="button" className="icon-btn" onClick={goBack} aria-label={label} title={label}>
      <BackArrowIcon />
    </button>
  )
}
