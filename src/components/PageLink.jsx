import { Link } from 'react-router-dom'
import { useOpenPage } from '../lib/useOpenPage'

// A link to a page that opens with a movement (pageGrowth.js). `page` says
// which one: a key of pageChunks.js. With the keyboard, in a new tab, or with
// less motion asked for, it's an ordinary link.
export default function PageLink({ to, page, onClick, ...rest }) {
  const openPage = useOpenPage()
  function open(event) {
    onClick?.(event)
    openPage(event, page, to)
  }
  return <Link to={to} onClick={open} {...rest} />
}
