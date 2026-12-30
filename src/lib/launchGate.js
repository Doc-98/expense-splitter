// Whether the page under the launch animation is still loading. Every
// LoadingState (Skeleton.jsx) holds the gate while it's on screen, so the
// animation can wait for whichever page the app opened on without that page
// knowing about it.
let holds = 0

export function holdLaunch() {
  holds += 1
  let released = false
  return () => {
    if (released) return
    released = true
    holds -= 1
  }
}

export function isPageLoading() {
  return holds > 0
}

// The longest the animation covers a page that's still loading. After this
// the page shows its own placeholders instead.
export const MAX_PAGE_WAIT_MS = 2500

const LOOK_MS = 50

// Calls `start` once nothing is over the page any more: the launch animation, or
// the sign-in page on its way out (takeSeat.js). At once when neither is there.
// For what a page plays only once. Returns how to
// call that off.
export function onceUncovered(start) {
  const covered = () => document.querySelector('.launch, .door.is-picture') !== null
  if (!covered()) {
    start()
    return () => {}
  }
  const looking = setInterval(() => {
    if (covered()) return
    clearInterval(looking)
    start()
  }, LOOK_MS)
  return () => clearInterval(looking)
}
