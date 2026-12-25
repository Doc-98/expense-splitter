// The two launch animations, drawn on the elements LaunchAnimation.jsx
// renders. Each one: an entrance, a wait while the app is still loading, then
// the page revealed. Both take about 1.2s when nothing is left to load.

const SETTLE = 'cubic-bezier(0.22, 1, 0.36, 1)'
const TRAVEL = 'cubic-bezier(0.65, 0, 0.2, 1)'
const CREAM = 'var(--on-brand)'
const POLL_MS = 40

// The mark's own size (.launch-tile) and how big the "S" is in it.
const TILE = 64
const TILE_LETTER = 34
// Fraunces' "S", in font units (2000 per em): the middle of its ink.
const S_INK_X = 609 / 2000
const S_INK_Y = 698 / 2000

export function canAnimate() {
  return typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function'
}

export function prefersReducedMotion() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

// Animations tied to one play: `signal` cancels whatever is still running,
// and every pending step then rejects, which ends the sequence.
function createPlayer(signal) {
  const running = new Set()
  signal.addEventListener('abort', () => running.forEach((a) => a.cancel()), { once: true })
  return {
    animate(el, keyframes, duration, { easing = SETTLE, delay = 0, fill = 'both', iterations = 1 } = {}) {
      signal.throwIfAborted()
      const animation = el.animate(keyframes, { duration, easing, delay, fill, iterations })
      running.add(animation)
      animation.finished.catch(() => {})
      return animation.finished
    },
    wait(ms) {
      return new Promise((resolve, reject) => {
        signal.throwIfAborted()
        const stop = () => {
          clearTimeout(timer)
          reject(signal.reason)
        }
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', stop)
          resolve()
        }, ms)
        signal.addEventListener('abort', stop, { once: true })
      })
    },
  }
}

async function waitUntil(isReady, player) {
  while (!isReady()) await player.wait(POLL_MS)
}

// The page underneath comes in piece by piece. Its blocks are animated one by
// one, never the .page itself: a transform there would take the floating
// buttons (position: fixed) out of their corner. Resolves when the last block
// is in: a sequence has to wait for it, since ending one cancels what's left.
function revealPage(player, { delay, withHeader = true }) {
  const page = document.querySelector('.page')
  const blocks = [
    ...(withHeader ? document.querySelectorAll('.app-header') : []),
    ...(page ? [...page.children].slice(0, 12) : []),
  ]
  return Promise.all(
    blocks.map((el, i) =>
      player.animate(el, [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], 420, {
        delay: delay + Math.min(i, 7) * 35,
        fill: 'backwards',
      })
    )
  )
}

// "The split": the mark fills the screen, a cut runs through the S, and the
// two halves slide apart. While loading, the cut creeps towards the S.
async function playSplit({ root, isReady, player }) {
  const { ground, tile, cut, halves } = parts(root)
  const width = root.clientWidth
  const height = root.clientHeight
  const cx = width / 2
  const cy = height / 2
  const slope = 0.24
  const rise = slope * cx
  const angle = `rotate(${-Math.atan2(2 * rise, width)}rad)`

  // The tile is as big as the screen, clipped to the mark's square.
  const panel = tile.parentElement
  panel.classList.add('is-panel')
  cut.style.width = `${Math.hypot(width, 2 * rise)}px`
  cut.style.top = `${cy + rise - 1}px`

  const grown = 1.7
  player.animate(tile, [{ transform: 'none' }, { transform: `scale(${grown})` }], 400, { easing: TRAVEL, delay: 40 })
  await player.animate(
    panel,
    [
      { clipPath: `inset(${cy - TILE / 2}px ${cx - TILE / 2}px round 14px)` },
      { clipPath: 'inset(0px 0px round 0px)' },
    ],
    400,
    { easing: TRAVEL, delay: 40 }
  )

  let reached = 0
  if (!isReady()) {
    player.animate(cut, [{ transform: `${angle} scaleX(0)` }, { transform: `${angle} scaleX(0.42)` }], 12000, {
      easing: 'cubic-bezier(0.1, 0.7, 0.3, 1)',
    })
    await waitUntil(isReady, player)
    const now = new DOMMatrix(getComputedStyle(cut).transform)
    reached = Math.hypot(now.a, now.b)
  }
  await player.animate(
    cut,
    [{ transform: `${angle} scaleX(${reached})` }, { transform: `${angle} scaleX(1)` }],
    200,
    { easing: 'cubic-bezier(0.5, 0, 0.3, 1)' }
  )

  // Two copies of the green screen, one clipped to each side of the cut, and
  // wider than the screen so no side edge shows as they slide.
  const over = 0.3 * height
  const edge = rise + slope * over
  const cutLeft = `0 ${cy + edge}px`
  const cutRight = `100% ${cy - edge}px`
  halves[0].style.clipPath = `polygon(0 0, 100% 0, ${cutRight}, ${cutLeft})`
  halves[1].style.clipPath = `polygon(${cutLeft}, ${cutRight}, 100% 100%, 0 100%)`
  for (const half of halves) {
    half.style.left = half.style.right = `${-over}px`
    half.style.visibility = 'visible'
    half.firstElementChild.style.transform = `scale(${grown})`
  }
  ground.style.visibility = panel.style.visibility = cut.style.visibility = 'hidden'
  root.classList.add('is-leaving')

  const revealed = revealPage(player, { delay: 60 })
  const far = cy + edge + 20
  const slide = { easing: 'cubic-bezier(0.6, 0, 0.15, 1)' }
  await Promise.all([
    player.animate(halves[0], [{ transform: 'none' }, { transform: `translate(${-far * slope}px, ${-far}px)` }], 520, slide),
    player.animate(halves[1], [{ transform: 'none' }, { transform: `translate(${far * slope}px, ${far}px)` }], 520, slide),
    revealed,
  ])
}

// "The name": the S leaves the mark and the rest of the name follows it, then
// the name flies to its place in the header (or fades, on a page without one).
async function playName({ root, isReady, player }) {
  const { ground, tile, word, line } = parts(root)
  // The name is live text: wait briefly for its font, with the mark on screen.
  // If the font can't load, the fallback font plays.
  await Promise.race([document.fonts?.load("600 46px 'Fraunces'", 'Spesa').catch(() => {}), player.wait(400)])

  const letters = [...word.children]
  const [s, ...rest] = letters
  const size = parseFloat(getComputedStyle(word).fontSize)
  const left = (root.clientWidth - word.offsetWidth) / 2
  const top = (root.clientHeight - word.offsetHeight) / 2
  word.style.left = `${left}px`
  word.style.top = `${top}px`

  // Lay the letter exactly over the mark's drawn S.
  const inkX = S_INK_X * size
  const inkY = baselineOf(s, size) - S_INK_Y * size
  s.style.transformOrigin = `${inkX}px ${inkY}px`
  const dx = root.clientWidth / 2 - (left + s.offsetLeft + inkX)
  const dy = root.clientHeight / 2 - (top + s.offsetTop + inkY)

  const green = getComputedStyle(word).color
  for (const letter of rest) letter.style.opacity = 0
  tile.firstElementChild.style.visibility = 'hidden'
  word.style.visibility = 'visible'

  player.animate(tile, [{ transform: 'none', opacity: 1 }, { transform: 'scale(0.82)', opacity: 0 }], 240, { delay: 60 })
  player.animate(s, [{ color: CREAM }, { color: green }], 110, { easing: 'linear', delay: 60 })
  // Each letter waits until the S has cleared its place: nothing ever shows
  // through or behind it.
  rest.forEach((letter, i) => {
    player.animate(letter, [{ opacity: 0, transform: 'translateX(-6px)' }, { opacity: 1, transform: 'none' }], 320, {
      delay: 350 + i * 50,
    })
  })
  await player.animate(
    s,
    [{ transform: `translate(${dx}px, ${dy}px) scale(${TILE_LETTER / size})` }, { transform: 'none' }],
    420,
    { easing: TRAVEL, delay: 60 }
  )
  await player.wait(250)

  if (!isReady()) {
    player.animate(line, [{ opacity: 0 }, { opacity: 1 }], 250)
    player.animate(line.firstElementChild, [{ transform: 'translateX(-110%)' }, { transform: 'translateX(260%)' }], 1100, {
      easing: 'ease-in-out',
      iterations: Infinity,
    })
    await waitUntil(isReady, player)
    player.animate(line, [{ opacity: 1 }, { opacity: 0 }], 120)
  }

  root.classList.add('is-leaving')
  player.animate(ground, [{ opacity: 1 }, { opacity: 0 }], 200, { easing: 'linear' })
  const brand = document.querySelector('.app-header-wordmark')
  if (!brand) {
    const fading = player.animate(word, [{ opacity: 1 }, { opacity: 0 }], 240)
    await Promise.all([revealPage(player, { delay: 60 }), fading])
    return
  }

  const to = brand.getBoundingClientRect()
  const scale = parseFloat(getComputedStyle(brand).fontSize) / size
  brand.style.visibility = 'hidden'
  let revealed
  try {
    revealed = Promise.all([
      revealPage(player, { delay: 340, withHeader: false }),
      ...[...document.querySelectorAll('.app-header-version, .app-header > .account-chip')].map((el) =>
        player.animate(el, [{ opacity: 0 }, { opacity: 1 }], 300, { delay: 260, fill: 'backwards' })
      ),
    ])
    // Awaited below; cancelling before then must not count as unhandled.
    revealed.catch(() => {})
    await player.animate(
      word,
      [{ transform: 'none' }, { transform: `translate(${to.left - left}px, ${to.top - top}px) scale(${scale})` }],
      520,
      { easing: TRAVEL }
    )
  } finally {
    brand.style.visibility = ''
  }
  // The header's own name takes over while the last blocks settle.
  word.style.visibility = 'hidden'
  await revealed
}

// The logo, not moving: for reduced motion, for a page refresh, and wherever
// the browser can't animate. A ring shows (by CSS) if it takes a while.
async function playStill({ root, isReady, player }) {
  await waitUntil(isReady, player)
  root.classList.add('is-leaving')
  if (canAnimate()) await player.animate(root, [{ opacity: 1 }, { opacity: 0 }], 160, { easing: 'ease-out' })
}

function parts(root) {
  const find = (name) => root.querySelector(`.launch-${name}`)
  return {
    ground: find('ground'),
    tile: find('tile'),
    cut: find('cut'),
    word: find('word'),
    line: find('line'),
    halves: [...root.querySelectorAll('.launch-half')],
  }
}

// Where a letter's baseline sits below its box's top edge.
function baselineOf(el, size) {
  const box = el.offsetHeight
  const context = document.createElement('canvas').getContext?.('2d')
  if (!context) return box * 0.75
  context.font = `600 ${size}px Fraunces, Georgia, serif`
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = context.measureText('S')
  // Older browsers don't measure the font's own box.
  if (up === undefined || down === undefined) return box * 0.75
  return (box - (up + down)) / 2 + up
}

const PLAYS = { split: playSplit, name: playName, still: playStill }

// Plays `look` on `root` and resolves true once the page is showing, or false
// when it was cancelled through `signal`.
export async function playLaunch({ look, root, isReady, signal }) {
  const player = createPlayer(signal)
  try {
    await PLAYS[look]({ root, isReady, player })
    return true
  } catch (error) {
    // An animation must never keep the app covered: anything unexpected ends
    // it, once there's a page to show.
    if (signal.aborted) return false
    console.error('Launch animation failed:', error)
    try {
      await waitUntil(isReady, player)
      return true
    } catch {
      return false
    }
  }
}
