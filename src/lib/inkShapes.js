// The outlines of the ink that covers the screen (InkOverlay.jsx), as SVG
// path strings. Pure: same numbers in, same path out.

// A wobble between about -1 and 1 that repeats every full turn, so a closed
// blot has no seam. `seed` gives each layer its own outline.
function lobes(angle, seed) {
  return Math.sin(angle * 3 + seed) * 0.5 + Math.sin(angle * 5 + seed * 2.3) * 0.3 + Math.sin(angle * 9 + seed * 1.7) * 0.2
}

const n = (value) => Math.round(value * 10) / 10

// A smooth curve through every point (Catmull-Rom as cubic Beziers).
function curve(points, closed) {
  const count = points.length
  const at = (i) => (closed ? points[(i + count) % count] : points[Math.min(count - 1, Math.max(0, i))])
  let path = ''
  for (let i = 0; i < (closed ? count : count - 1); i++) {
    const [before, from, to, after] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    path +=
      `C${n(from[0] + (to[0] - before[0]) / 6)} ${n(from[1] + (to[1] - before[1]) / 6)}` +
      ` ${n(to[0] - (after[0] - from[0]) / 6)} ${n(to[1] - (after[1] - from[1]) / 6)} ${n(to[0])} ${n(to[1])}`
  }
  return path
}

const BLOT_POINTS = 60

// Ink spreading out from a point.
export function blotPath(x, y, radius, seed) {
  const points = Array.from({ length: BLOT_POINTS }, (_, i) => {
    const angle = (i / BLOT_POINTS) * Math.PI * 2
    const r = radius * (1 + 0.2 * lobes(angle, seed))
    return [x + Math.cos(angle) * r, y + Math.sin(angle) * r]
  })
  return `M${n(points[0][0])} ${n(points[0][1])}${curve(points, true)}Z`
}

// Ink filling everything above a wavy edge, for when it pulls back up.
export function curtainPath(width, edge, waviness, seed) {
  const points = []
  for (let x = width + 30; x >= -30; x -= 15) points.push([x, edge + waviness * lobes(x / 210, seed)])
  return `M-30 -40L${width + 30} -40L${n(points[0][0])} ${n(points[0][1])}${curve(points, false)}Z`
}

// The radius that is sure to cover a screen from (x, y), wobble included.
export function coveringRadius(x, y, width, height) {
  return Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) / 0.78
}
