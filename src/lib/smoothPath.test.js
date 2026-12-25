import { describe, expect, it } from 'vitest'
import { smoothPath } from './smoothPath'

// The heights the drawn curve actually reaches, by walking each cubic.
function heights(path) {
  const numbers = path.match(/-?\d+(\.\d+)?(e-?\d+)?/g).map(Number)
  let y0 = numbers[1]
  const ys = [y0]
  for (let i = 2; i < numbers.length; i += 6) {
    const [, y1, , y2, , y3] = numbers.slice(i, i + 6)
    for (let t = 0.05; t <= 1.0001; t += 0.05) {
      const u = 1 - t
      ys.push(u ** 3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3)
    }
    y0 = y3
  }
  return ys
}

// SVG's y grows downwards: 194 is the chart's zero line, 24 its top.
const ZERO = 194
const TOP = 24

describe('smoothPath', () => {
  it('stays on the zero line until a rise actually starts', () => {
    const ys = heights(smoothPath([[0, ZERO], [50, ZERO], [100, ZERO], [150, TOP], [200, ZERO], [250, ZERO]]))
    expect(Math.max(...ys)).toBeLessThanOrEqual(ZERO + 1e-9)
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(TOP - 1e-9)
  })

  it('never leaves the range of its points, however jagged they are', () => {
    const jagged = [190, 30, 194, 194, 100, 101, 24, 180, 194, 60].map((y, i) => [i * 40, y])
    const ys = heights(smoothPath(jagged))
    expect(Math.max(...ys)).toBeLessThanOrEqual(ZERO + 1e-9)
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(TOP - 1e-9)
  })

  it('passes through every point', () => {
    expect(smoothPath([[0, 10], [10, 20], [20, 5]])).toMatch(/^M0,10 C.* 10,20 C.* 20,5$/)
  })

  it('has nothing to draw with fewer than two points', () => {
    expect(smoothPath([[0, 10]])).toBe('')
  })
})
