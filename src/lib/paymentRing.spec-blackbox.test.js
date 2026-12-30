import { describe, expect, it } from 'vitest'
import { RING_MOST_PEOPLE, ringLayout } from './paymentRing'

describe('paymentRing (brief points 17 & 21)', () => {
  it('caps the ring at 12 people', () => {
    expect(RING_MOST_PEOPLE).toBe(12)
  })

  it('places the first spot at the bottom and returns one spot per person', () => {
    for (const count of [2, 3, 6, 12]) {
      const layout = ringLayout(count, 360)
      expect(layout.spots).toHaveLength(count)
      expect(layout.width).toBeGreaterThan(0)
      expect(layout.height).toBeGreaterThan(0)
      expect(layout.face).toBeGreaterThan(0)
      expect(layout.seat).toBeGreaterThanOrEqual(layout.face)

      const first = layout.spots[0]
      expect(first.x).toBeCloseTo(layout.cx, 1)
      expect(first.y).toBeGreaterThan(layout.cy)

      for (const spot of layout.spots) {
        expect(spot.x).toBeGreaterThanOrEqual(0)
        expect(spot.x).toBeLessThanOrEqual(layout.width)
        expect(spot.y).toBeGreaterThanOrEqual(0)
        expect(spot.y).toBeLessThanOrEqual(layout.height)
      }
    }
  })

  it('keeps spots evenly spaced around the centre and non-overlapping', () => {
    const layout = ringLayout(6, 360)
    const radii = layout.spots.map((s) => Math.hypot(s.x - layout.cx, s.y - layout.cy))
    for (const r of radii) {
      expect(r).toBeCloseTo(radii[0], 1)
    }

    for (let i = 0; i < layout.spots.length; i += 1) {
      for (let j = i + 1; j < layout.spots.length; j += 1) {
        const d = Math.hypot(layout.spots[i].x - layout.spots[j].x, layout.spots[i].y - layout.spots[j].y)
        expect(d).toBeGreaterThanOrEqual(layout.face - 1)
      }
    }
  })

  it('falls back to a width of its own when none is provided', () => {
    const layout = ringLayout(4)
    expect(layout.width).toBeGreaterThan(0)
    expect(layout.height).toBeGreaterThan(0)
    expect(layout.spots).toHaveLength(4)
  })
})
