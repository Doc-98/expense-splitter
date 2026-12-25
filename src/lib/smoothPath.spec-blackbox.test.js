// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { smoothPath } from './smoothPath'

function parseSegments(d) {
  const tokens = d.match(/[MC]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi)
  if (!tokens || tokens[0] !== 'M') return { start: null, segments: [] }
  let prev = [Number(tokens[1]), Number(tokens[2])]
  const start = prev
  const segments = []
  let i = 3
  while (i < tokens.length) {
    if (tokens[i] === 'C') i++
    const x1 = Number(tokens[i++])
    const y1 = Number(tokens[i++])
    const x2 = Number(tokens[i++])
    const y2 = Number(tokens[i++])
    const x = Number(tokens[i++])
    const y = Number(tokens[i++])
    segments.push({ p0: prev, c1: [x1, y1], c2: [x2, y2], p1: [x, y] })
    prev = [x, y]
  }
  return { start, segments }
}

function cubicAt(p0, p1, p2, p3, t) {
  const mt = 1 - t
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3
}

function expectNoOvershoot(points) {
  const d = smoothPath(points)
  const { start, segments } = parseSegments(d)
  expect(start).toEqual(points[0])
  expect(segments).toHaveLength(points.length - 1)

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]
    expect(seg.p1).toEqual(points[i + 1])
    const lo = Math.min(seg.p0[1], seg.p1[1])
    const hi = Math.max(seg.p0[1], seg.p1[1])
    for (let step = 0; step <= 100; step++) {
      const t = step / 100
      const y = cubicAt(seg.p0[1], seg.c1[1], seg.c2[1], seg.p1[1], t)
      expect(y).toBeGreaterThanOrEqual(lo - 1e-6)
      expect(y).toBeLessThanOrEqual(hi + 1e-6)
    }
  }
  return d
}

describe('smoothPath (motion-and-polish brief)', () => {
  it('returns empty string for fewer than two points', () => {
    expect(smoothPath([])).toBe('')
    expect(smoothPath([[10, 20]])).toBe('')
  })

  it('produces an SVG M ... C ... path with one curve per pair of points', () => {
    const pts = [
      [0, 10],
      [50, 40],
      [100, 20],
    ]
    const d = expectNoOvershoot(pts)
    expect(d).toMatch(/^M/)
    expect(d).toContain('C')
  })

  it('never dips below zero between points on steep drops to zero', () => {
    const pts = [
      [0, 100],
      [20, 0],
      [40, 0],
      [60, 80],
      [80, 0],
      [100, 0],
    ]
    const d = expectNoOvershoot(pts)
    const { segments } = parseSegments(d)
    for (const seg of segments) {
      for (let step = 0; step <= 100; step++) {
        const y = cubicAt(seg.p0[1], seg.c1[1], seg.c2[1], seg.p1[1], step / 100)
        expect(y).toBeGreaterThanOrEqual(-1e-6)
      }
    }
  })

  it('stays strictly between neighbouring y values for sharp alternating spikes and plateaus', () => {
    expectNoOvershoot([
      [0, 0],
      [10, 100],
      [20, 100],
      [30, 0],
      [40, 100],
      [50, 0],
    ])
    expectNoOvershoot([
      [0, 50],
      [100, 50],
    ])
    expectNoOvershoot([
      [0, 5],
      [30, 95],
    ])
  })

  it('handles negative y values without overshooting neighbouring points', () => {
    expectNoOvershoot([
      [0, -10],
      [20, 30],
      [40, -5],
      [60, -5],
    ])
  })
})
