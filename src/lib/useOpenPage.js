import { useNavigate } from 'react-router-dom'
import { pageChunks } from './pageChunks'
import { growsOn, isAboutToChange, openPage, rememberPlace } from './pageGrowth'

// How long a tap waits for a page's code before it just changes page.
const CODE_WAIT_MS = 250

// Of all the links that do this: the last one tapped is the one that opens.
let taps = 0

// For the click on a link to a page that opens with a movement
// (pageGrowth.js): `open(event, page, to)`, with `page` a key of
// pageChunks.js. With the keyboard, in a new tab, or with less motion asked
// for, it stays an ordinary link.
export function useOpenPage() {
  const navigate = useNavigate()
  return async function open(event, page, to) {
    // Closing it may move, also when opening it doesn't.
    rememberPlace()
    // Already there (the account chip, on the settings page): nothing opens.
    if (!growsOn(event) || to === window.location.pathname) return
    event.preventDefault()
    const go = () => navigate(to)
    // The new page has to be able to draw itself right away: the browser
    // holds the old one still in the meantime.
    const here = window.location.href
    const tap = ++taps
    const loaded = await Promise.race([
      pageChunks[page]().then(() => true, () => false),
      new Promise((resolve) => setTimeout(resolve, CODE_WAIT_MS, false)),
    ])
    // Something else was tapped meanwhile.
    if (tap !== taps || isAboutToChange() || window.location.href !== here) return
    if (loaded) openPage(page, go)
    else go()
  }
}
