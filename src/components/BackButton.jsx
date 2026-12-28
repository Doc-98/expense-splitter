import { Link, useNavigate } from 'react-router-dom'
import { closePage, growsOn } from '../lib/pageGrowth'
import { BackArrowIcon } from './icons'

// The single "go back" control every page's header uses, replacing what
// used to be 14 separate "← Back"/"← Groups" text links — a `to` prop
// renders a Link to a fixed destination (most pages); omit it and pass
// `onClick` instead for a page that goes back to wherever the browser
// history actually came from (useSafeBack.js: navigate(-1), same as the
// back button itself would do, or a fixed fallback when the page was
// opened directly and there's no history to go back to). With both, the
// link's own click goes through `onClick` first. `page` plays the way the page opened backwards
// (pageGrowth.js; a key of pageChunks.js). `label`
// defaults to the generic "Back" but a few callers (GroupView,
// AccountStats — both go to a named destination, not "whatever's one
// level up") pass something more specific, same idea as
// the Share/Stats/Settings icons' own aria-labels.
export default function BackButton({ to, onClick, page, label = 'Back' }) {
  if (page) return <PageBackButton to={to} onClick={onClick} page={page} label={label} />
  if (to) {
    return (
      <Link to={to} onClick={onClick} className="icon-btn" aria-label={label} title={label}>
        <BackArrowIcon />
      </Link>
    )
  }
  return (
    <button type="button" className="icon-btn" onClick={onClick} aria-label={label} title={label}>
      <BackArrowIcon />
    </button>
  )
}

function PageBackButton({ to, onClick, page, label }) {
  const navigate = useNavigate()
  const goBack = to ? () => navigate(to) : onClick

  function close(event) {
    if (growsOn(event)) {
      event.preventDefault()
      closePage(page, goBack)
    } else if (!to) {
      onClick()
    }
  }
  return <BackButton to={to} onClick={close} label={label} />
}
