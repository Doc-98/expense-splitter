import { describe, expect, it } from 'vitest'
import { RING_MOST_PEOPLE, ringLayout, ringRoad } from './paymentRing'

const counts = Array.from({ length: RING_MOST_PEOPLE - 1 }, (_, i) => i + 2)

describe('ringLayout', () => {
  it('puts you at the bottom, in the middle', () => {
    const { spots, cx } = ringLayout(6)
    expect(spots[0].x).toBeCloseTo(cx)
    expect(spots[0].y).toBe(Math.max(...spots.map((s) => s.y)))
  })

  it.each([288, 358])('keeps everyone inside a %ipx ring, without faces touching', (width) => {
    for (const count of counts) {
      const { spots, face, seat, height } = ringLayout(count, width)
      for (const { x, y } of spots) {
        expect(x - seat / 2).toBeGreaterThanOrEqual(-0.5)
        expect(x + seat / 2).toBeLessThanOrEqual(width + 0.5)
        expect(y - face / 2).toBeGreaterThanOrEqual(0)
        expect(y + face / 2 + 36).toBeLessThanOrEqual(height)
      }
      spots.forEach((a, i) =>
        spots.slice(i + 1).forEach((b) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(face))
      )
    }
  })
})

describe('a narrow ring', () => {
  it('grows taller for ten people, so no balance ends up under the next face', () => {
    const ring = ringLayout(10, 288)
    expect(ring.height).toBeGreaterThan(ringLayout(10).height)
    ring.spots.slice(1).forEach((a, i, others) => {
      const b = others[i + 1]
      if (b) expect(Math.abs(a.x - b.x) >= 51 || Math.abs(a.y - b.y) >= 77).toBe(true)
    })
  })
})

describe('ringRoad', () => {
  it('draws a road between any two people, never with a broken number', () => {
    for (const count of counts) {
      const ring = ringLayout(count)
      ring.spots.forEach((a) =>
        ring.spots.forEach((b) => {
          if (a === b) return
          const road = ringRoad(ring, a, b)
          expect(road.d).toMatch(/^M-?[\d.]+ -?[\d.]+ Q-?[\d.]+ -?[\d.]+ -?[\d.]+ -?[\d.]+$/)
          expect(road.head(13)).not.toContain('NaN')
        })
      )
    }
  })
})
