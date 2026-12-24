// Cutting a picture that's ready for Free OCR into strips, top to bottom, so
// what's in the first ones can be shown while the rest is read.

// Tall enough for several rows of print.
const STRIP = 0.45 // of the width
const SEARCH = 0.6 // of a strip, past its end, to find a place to cut
const MIN_GAP = 5 // rows of pixels
const PADDING = 20 // white above and below: print touching the edge is misread
const SIDES = 0.06 // of the width, left out: the paper's edges leave marks there
const MAX_INK = 0.004 // of a row: the odd speck in the white between two lines

// Where each strip ends, the last at `height`. Only ever between two lines of
// print: where there's no clear gap, the strip goes on. `rgba` is black on
// white.
export function stripEnds(rgba, width, height) {
  const side = Math.round(width * SIDES)
  const isBlank = (y) => {
    let ink = 0
    for (let x = side; x < width - side; x++) if (rgba[(y * width + x) * 4] < 128) ink++
    return ink <= width * MAX_INK
  }
  const strip = Math.round(width * STRIP)
  const ends = []
  let from = 0
  while (height - from > strip * 1.5) {
    const cut = findGap(isBlank, from + strip, Math.min(height, Math.round(from + strip * (1 + SEARCH))))
    if (cut === null) {
      from += strip
      continue
    }
    ends.push(cut)
    from = cut
  }
  return [...ends, height]
}

// The strips themselves, as { pixels, height }, all as wide as the picture.
export function cutStrips(rgba, width, height) {
  let top = 0
  return stripEnds(rgba, width, height).map((end) => {
    const pixels = new Uint8ClampedArray(width * (end - top + 2 * PADDING) * 4).fill(255)
    pixels.set(rgba.subarray(width * top * 4, width * end * 4), width * PADDING * 4)
    const strip = { pixels, height: end - top + 2 * PADDING }
    top = end
    return strip
  })
}

// The middle of the widest gap between two rows, null if there's none.
function findGap(isBlank, from, to) {
  let best = null
  let start = from
  for (let y = from; y <= to; y++) {
    if (y < to && isBlank(y)) continue
    if (y - start >= MIN_GAP && (!best || y - start > best.size)) best = { size: y - start, middle: Math.floor((start + y) / 2) }
    start = y + 1
  }
  return best && best.middle
}
