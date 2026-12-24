// Finds the receipt in a photo: a big, bright, roughly rectangular patch on
// something darker. Works on a small copy of the photo (RGBA pixels), so it
// takes a few milliseconds.
//
// Returns the four corners { x, y }, from the top left clockwise, or null
// when nothing stands out clearly: a white table, a receipt filling the whole
// photo. A wrong cut would lose items without a word, so any doubt is a null.

const MIN_SHARE = 0.06 // of the photo; anything smaller is more likely a napkin
const MAX_SHARE = 0.93 // nothing worth cutting away
const EDGE_DROP = 0.85 // just outside the paper it's at least this much darker
const MIN_EDGE = 0.6 // of each side, that has such an edge
const MIN_FILL = 0.86 // how much of its own outline the patch fills
const MAX_OTHER = 0.25 // of the paper's size: another bright patch this big may be a receipt too
const MIN_PIECE = 0.01 // of the photo, for a part of the paper split off by a dark band

export function findReceipt(rgba, width, height) {
  const light = closeText(whiteness(rgba), width, height)
  // One level isn't enough: with half the paper in shadow, the usual one
  // finds only the other half. The biggest patch that looks like paper wins,
  // since too much is safe and too little loses items.
  const usual = otsu(light)
  let best = null
  for (const part of [1.15, 1, 0.85, 0.7, 0.55, 0.4]) {
    const found = paperAt(light, width, height, usual * part)
    if (found && (!best || found.size > best.size * 1.02)) best = found
  }
  return best && !best.others ? best.corners : null
}

function paperAt(light, width, height, threshold) {
  const patches = brightPatches(light, width, height, threshold)
  if (!patches.length) return null
  let paper = patches[0]
  let hull = convexHull(outline(paper, width))
  let largestOther = 0
  for (const piece of patches.slice(1)) {
    const joined = convexHull([...hull, ...outline(piece, width)])
    if ((paper.length + piece.length) / area(joined) < MIN_FILL) {
      largestOther = Math.max(largestOther, piece.length)
      continue
    }
    paper = paper.concat(piece)
    hull = joined
  }

  const share = paper.length / light.length
  if (share < MIN_SHARE || share > MAX_SHARE) return null
  const size = area(hull)
  if (paper.length / size < MIN_FILL) return null
  const box = smallestBox(hull)
  if (size / area(box) < MIN_FILL) return null

  // Seen at an angle the paper isn't a rectangle: the outline's own corners
  // are better then, if they cover it.
  const own = box.map((corner) => nearest(hull, corner))
  const corners = area(own) / size > 0.95 ? own : box
  return hasEdges(light, width, height, corners) ? { size, corners, others: largestOther > paper.length * MAX_OTHER } : null
}

// The darkest of the three colours: high only for white and grey, so a pale
// wooden table stays apart from the paper on it.
function whiteness(rgba) {
  const out = new Uint8Array(rgba.length / 4)
  for (let i = 0; i < out.length; i++) out[i] = Math.min(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2])
  return out
}

// Each pixel becomes the brightest one near it, then the darkest of those:
// print disappears into the paper and the paper keeps its size.
function closeText(pixels, width, height, radius = 3) {
  const spread = (from, pick) => slide(slide(from, width, height, radius, 1, pick), width, height, radius, width, pick)
  return spread(spread(pixels, Math.max), Math.min)
}

function slide(from, width, height, radius, step, pick) {
  const out = new Uint8Array(from.length)
  const length = step === 1 ? width : height
  for (let i = 0; i < from.length; i++) {
    const at = step === 1 ? i % width : Math.floor(i / width)
    let value = from[i]
    for (let d = -radius; d <= radius; d++) {
      if (at + d >= 0 && at + d < length) value = pick(value, from[i + d * step])
    }
    out[i] = value
  }
  return out
}

// The brightness that best splits the photo in two (Otsu's method).
export function otsu(pixels) {
  const histogram = new Array(256).fill(0)
  for (const p of pixels) histogram[p]++
  const sum = histogram.reduce((total, n, value) => total + n * value, 0)
  let [below, belowSum, best, threshold] = [0, 0, 0, 0]
  for (let value = 0; value < 256; value++) {
    below += histogram[value]
    belowSum += value * histogram[value]
    const above = pixels.length - below
    if (!below || !above) continue
    const spread = below * above * (belowSum / below - (sum - belowSum) / above) ** 2
    if (spread > best) [best, threshold] = [spread, value]
  }
  return threshold
}

// Connected areas brighter than `threshold`, the largest first.
function brightPatches(pixels, width, height, threshold) {
  const seen = new Uint8Array(pixels.length)
  const patches = []
  for (let start = 0; start < pixels.length; start++) {
    if (seen[start] || pixels[start] <= threshold) continue
    const patch = [start]
    seen[start] = 1
    const visit = (i) => {
      if (seen[i] || pixels[i] <= threshold) return
      seen[i] = 1
      patch.push(i)
    }
    for (let k = 0; k < patch.length; k++) {
      const i = patch[k]
      const x = i % width
      if (x > 0) visit(i - 1)
      if (x < width - 1) visit(i + 1)
      if (i >= width) visit(i - width)
      if (i < width * (height - 1)) visit(i + width)
    }
    if (patch.length >= pixels.length * MIN_PIECE) patches.push(patch)
  }
  return patches.sort((a, b) => b.length - a.length)
}

// Paper ends abruptly. A patch of table that only happens to be lit better
// fades out instead. The receipt can run off the photo on two sides; with
// more there's too little left to tell it by.
function hasEdges(pixels, width, height, corners) {
  const at = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? null : pixels[Math.floor(y) * width + Math.floor(x)])
  let offPhoto = 0
  const sharpSides = corners.every((from, i) => {
    const to = corners[(i + 1) % 4]
    const length = Math.hypot(to.x - from.x, to.y - from.y)
    // Pointing out of the paper, as the corners go clockwise.
    const out = { x: (to.y - from.y) / length, y: (from.x - to.x) / length }
    let sharp = 0
    let seen = 0
    for (let t = 0.05; t < 0.96; t += 0.03) {
      const [x, y] = [from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t]
      const inside = at(x - out.x * 4, y - out.y * 4)
      const outside = at(x + out.x * 4, y + out.y * 4)
      if (inside === null || outside === null) continue // the photo ends here too
      seen++
      if (outside < inside * EDGE_DROP) sharp++
    }
    if (seen < 5) offPhoto++
    return seen < 5 || sharp / seen >= MIN_EDGE
  })
  return sharpSides && offPhoto <= 2
}

// The first and last pixel of each row, enough for the hull.
function outline(patch, width) {
  const rows = new Map()
  for (const i of patch) {
    const x = i % width
    const y = (i - x) / width
    const row = rows.get(y)
    if (!row) rows.set(y, [x, x])
    else if (x < row[0]) row[0] = x
    else if (x > row[1]) row[1] = x
  }
  return [...rows].flatMap(([y, [left, right]]) => [
    { x: left, y },
    { x: right + 1, y },
    { x: left, y: y + 1 },
    { x: right + 1, y: y + 1 },
  ])
}

const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)

function convexHull(points) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  const half = (list) => {
    const chain = []
    for (const p of list) {
      while (chain.length > 1 && cross(chain.at(-2), chain.at(-1), p) <= 0) chain.pop()
      chain.push(p)
    }
    return chain.slice(0, -1)
  }
  return [...half(sorted), ...half(sorted.reverse())]
}

function area(polygon) {
  const twice = polygon.reduce((sum, p, i) => {
    const q = polygon[(i + 1) % polygon.length]
    return sum + p.x * q.y - q.x * p.y
  }, 0)
  return Math.abs(twice) / 2
}

// The smallest rectangle around the hull, which always lies along one of its
// sides. Turned at most 45 degrees either way, so up stays up.
function smallestBox(hull) {
  let best = null
  hull.forEach((p, i) => {
    const q = hull[(i + 1) % hull.length]
    const quarter = Math.PI / 2
    const side = Math.atan2(q.y - p.y, q.x - p.x)
    const angle = side - Math.round(side / quarter) * quarter
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
    const along = hull.map((h) => h.x * cos + h.y * sin)
    const down = hull.map((h) => h.y * cos - h.x * sin)
    const [left, right, top, bottom] = [Math.min(...along), Math.max(...along), Math.min(...down), Math.max(...down)]
    const size = (right - left) * (bottom - top)
    if (best && best.size <= size) return
    const at = (u, v) => ({ x: u * cos - v * sin, y: u * sin + v * cos })
    best = { size, corners: [at(left, top), at(right, top), at(right, bottom), at(left, bottom)] }
  })
  return best.corners
}

function nearest(points, to) {
  const distance = (p) => (p.x - to.x) ** 2 + (p.y - to.y) ** 2
  return points.reduce((best, p) => (distance(p) < distance(best) ? p : best))
}
