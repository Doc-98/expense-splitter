// Cutting a four-cornered piece out of a photo and laying it flat.
// Corners are { x, y }, from the top left clockwise.

const length = (a, b) => Math.hypot(b.x - a.x, b.y - a.y)

export function wholePhoto(width, height) {
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ]
}

// How big the piece is when flat, in the photo's own pixels.
export function flatSize([topLeft, topRight, bottomRight, bottomLeft]) {
  return {
    width: Math.max(length(topLeft, topRight), length(bottomLeft, bottomRight)),
    height: Math.max(length(topLeft, bottomLeft), length(topRight, bottomRight)),
  }
}

const centreOf = (corners) => ({
  x: corners.reduce((sum, c) => sum + c.x, 0) / 4,
  y: corners.reduce((sum, c) => sum + c.y, 0) / 4,
})

// `by`: 0.02 makes it 2% bigger on every side.
export function grow(corners, by) {
  const centre = centreOf(corners)
  const k = 1 + by * 2
  return corners.map((c) => ({ x: centre.x + (c.x - centre.x) * k, y: centre.y + (c.y - centre.y) * k }))
}

// Turned around its centre, and made bigger so that everything that was in it
// still is.
export function turn(corners, radians) {
  if (!radians) return corners
  const centre = centreOf(corners)
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)]
  const { width, height } = flatSize(corners)
  const wider = cos + (Math.abs(sin) * height) / width
  const taller = cos + (Math.abs(sin) * width) / height
  // Halfway along the top and the left side, from the centre.
  const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  const [topLeft, topRight, , bottomLeft] = corners
  const up = middle(topLeft, topRight)
  const left = middle(topLeft, bottomLeft)
  return corners.map((c) => {
    // The corner as so much along and so much down, each stretched.
    const [ax, ay] = [centre.x - left.x, centre.y - left.y]
    const [bx, by] = [centre.x - up.x, centre.y - up.y]
    const under = ax * by - bx * ay
    const along = (((c.x - centre.x) * by - bx * (c.y - centre.y)) / under) * wider
    const down = ((ax * (c.y - centre.y) - (c.x - centre.x) * ay) / under) * taller
    const [dx, dy] = [along * ax + down * bx, along * ay + down * by]
    return { x: centre.x + dx * cos - dy * sin, y: centre.y + dx * sin + dy * cos }
  })
}

// Whether a point lies within the corners.
function isWithin(corners, x, y) {
  return corners.every((from, i) => {
    const to = corners[(i + 1) % 4]
    return (to.x - from.x) * (y - from.y) - (to.y - from.y) * (x - from.x) >= 0
  })
}

// The piece as RGBA pixels of the size asked for. What lies outside the photo
// comes out white, and so does what lies outside `only`, if given. `source` is
// { data, width, height }, like ImageData.
export function layFlat(source, corners, width, height, only = null) {
  const out = new Uint8ClampedArray(width * height * 4).fill(255)
  const [a, b, c, d, e, f, g, h] = squareToCorners(corners)
  const { data } = source
  const maxX = source.width - 1
  const maxY = source.height - 1
  for (let row = 0; row < height; row++) {
    const v = (row + 0.5) / height
    for (let column = 0; column < width; column++) {
      const u = (column + 0.5) / width
      const depth = g * u + h * v + 1
      const x = (a * u + b * v + c) / depth - 0.5
      const y = (d * u + e * v + f) / depth - 0.5
      if (x < -0.5 || y < -0.5 || x > maxX + 0.5 || y > maxY + 0.5) continue
      if (only && !isWithin(only, x + 0.5, y + 0.5)) continue
      // Blend of the four pixels around the point.
      const x0 = Math.min(maxX, Math.max(0, Math.floor(x)))
      const y0 = Math.min(maxY, Math.max(0, Math.floor(y)))
      const right = x0 < maxX ? 4 : 0
      const below = y0 < maxY ? source.width * 4 : 0
      const fx = Math.min(1, Math.max(0, x - x0))
      const fy = Math.min(1, Math.max(0, y - y0))
      const from = (y0 * source.width + x0) * 4
      const to = (row * width + column) * 4
      for (let k = 0; k < 3; k++) {
        const top = data[from + k] * (1 - fx) + data[from + right + k] * fx
        const bottom = data[from + below + k] * (1 - fx) + data[from + below + right + k] * fx
        out[to + k] = top * (1 - fy) + bottom * fy
      }
    }
  }
  return out
}

// The perspective map from a 1 × 1 square to the corners (Heckbert, 1989).
function squareToCorners([p0, p1, p2, p3]) {
  const sx = p0.x - p1.x + p2.x - p3.x
  const sy = p0.y - p1.y + p2.y - p3.y
  const [dx1, dx2] = [p1.x - p2.x, p3.x - p2.x]
  const [dy1, dy2] = [p1.y - p2.y, p3.y - p2.y]
  const under = dx1 * dy2 - dx2 * dy1
  const g = (sx * dy2 - dx2 * sy) / under
  const h = (dx1 * sy - sx * dy1) / under
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h]
}

const MAX_TILT = 10 // degrees

// How far the lines of print lean, in radians, on a black and white picture
// (0 is ink). At the right angle the rows of print and the gaps between them
// are at their most distinct. 0 when no angle stands out.
export function printTilt(ink, width, height) {
  const points = []
  for (let i = 0; i < ink.length; i++) {
    if (ink[i] === 0) points.push(i % width, Math.floor(i / width))
  }
  if (points.length < 400) return 0
  const score = (degrees) => {
    const slope = Math.tan((degrees * Math.PI) / 180)
    const rows = new Float64Array(height + 2 * width)
    for (let i = 0; i < points.length; i += 2) rows[Math.round(points[i + 1] - points[i] * slope) + width]++
    let total = 0
    for (let i = 1; i < rows.length; i++) total += (rows[i] - rows[i - 1]) ** 2
    return total
  }
  const bestOf = (from, to, step) => {
    let best = { degrees: 0, score: score(0) }
    for (let degrees = from; degrees <= to; degrees += step) {
      const s = score(degrees)
      if (s > best.score * 1.02) best = { degrees, score: s }
    }
    return best.degrees
  }
  const rough = bestOf(-MAX_TILT, MAX_TILT, 0.5)
  const fine = rough && bestOf(rough - 0.4, rough + 0.4, 0.1)
  return (fine * Math.PI) / 180
}
