// Where everyone sits around a circle (Record a payment's, a group's table),
// and the curved road the money takes from one to another. In CSS pixels, from
// the ring's own top left corner.

// More than this and the names run into each other.
export const RING_MOST_PEOPLE = 12
const MOST_HEIGHT = 160
// Half as high as what's written in the middle.
const MIDDLE = 40

// You (the first) sit at the bottom, and the others go round clockwise. The
// ring is as wide as it can be, and taller where that's too narrow for what's
// written under one to clear the next one's face.
export function ringLayout(count, width = 358) {
  const crowded = count > 6
  const face = crowded ? 46 : 58
  const radius = crowded ? 142 : 128
  const roomy = crowded ? 72 : 92
  const rx = Math.min(radius, (width - roomy) / 2)
  const turn = (i) => Math.PI / 2 + (i * 2 * Math.PI) / count
  let ry = radius * 0.94
  const tight = (i) =>
    Math.abs(Math.cos(turn(i)) - Math.cos(turn(i + 1))) * rx < face / 2 + 28 &&
    Math.abs(Math.sin(turn(i)) - Math.sin(turn(i + 1))) * ry < face + 31
  while (ry < MOST_HEIGHT && Array.from({ length: count - 1 }, (_, i) => i + 1).some(tight)) ry += 4
  const seat = Math.min(roomy, Math.floor((Math.PI * (rx + ry)) / Math.max(count, 1)))
  const cx = width / 2
  const cy = ry + face / 2 + 8
  const spots = Array.from({ length: count }, (_, i) => {
    return { x: cx + rx * Math.cos(turn(i)), y: cy + ry * Math.sin(turn(i)) }
  })
  // `inner`: how wide something in the middle can be, clear of the faces beside
  // it and of what's written under them.
  const beside = spots.filter(({ y }) => y + face / 2 + 24 > cy - MIDDLE && y - face / 2 < cy + MIDDLE)
  const room = beside.map(({ x, y }) => Math.abs(x - cx) - (y + face / 2 > cy + MIDDLE ? face / 2 : seat * 0.42))
  const inner = 2 * Math.max(60, Math.min(rx - 24, ...room) - 6)
  return { width, height: Math.ceil(cy + ry + face / 2 + 42), face, seat, cx, cy, inner, spots }
}

const at = (n) => n.toFixed(1)

// The road from spot `a` to spot `b`, bent towards the middle, stopping short
// of both faces and of the name under one it leaves or reaches from below.
// `head(size)` is its arrowhead.
export function ringRoad(ring, a, b) {
  const pad = ring.face / 2 + 4
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  const bend = { x: mx + (ring.cx - mx) * 0.55, y: my + (ring.cy - my) * 0.55 }
  const stopShort = (spot, gap) => {
    const dx = bend.x - spot.x
    const dy = bend.y - spot.y
    const length = Math.hypot(dx, dy) || 1
    const reach = Math.min(gap + 36 * Math.max(0, dy / length), length)
    return { x: spot.x + (dx / length) * reach, y: spot.y + (dy / length) * reach }
  }
  const start = stopShort(a, pad)
  const end = stopShort(b, pad + 5)
  const angle = Math.atan2(end.y - bend.y, end.x - bend.x)
  const side = (turn, length) =>
    `${at(end.x + Math.cos(angle + turn) * length)} ${at(end.y + Math.sin(angle + turn) * length)}`
  return {
    d: `M${at(start.x)} ${at(start.y)} Q${at(bend.x)} ${at(bend.y)} ${at(end.x)} ${at(end.y)}`,
    head: (size) => `M${side(2.6, size)} L${side(0, 2)} L${side(-2.6, size)}`,
  }
}
