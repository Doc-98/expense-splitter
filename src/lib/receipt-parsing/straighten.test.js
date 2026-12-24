import { describe, expect, it } from 'vitest'
import { flatSize, grow, layFlat, printTilt, turn, wholePhoto } from './straighten'

const degrees = (radians) => (radians * 180) / Math.PI

describe('layFlat', () => {
  // Every pixel says where it is: red its column, green its row.
  const source = { width: 100, height: 100, data: new Uint8ClampedArray(100 * 100 * 4) }
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) source.data.set([x, y, 0, 255], (y * 100 + x) * 4)
  const pixel = (rgba, width, x, y) => [...rgba.slice((y * width + x) * 4, (y * width + x) * 4 + 4)]

  it('leaves the whole photo as it is', () => {
    expect(layFlat(source, wholePhoto(100, 100), 100, 100)).toEqual(source.data)
  })

  it('cuts out a piece', () => {
    const out = layFlat(source, [{ x: 20, y: 30 }, { x: 60, y: 30 }, { x: 60, y: 80 }, { x: 20, y: 80 }], 40, 50)
    expect(pixel(out, 40, 0, 0)).toEqual([20, 30, 0, 255])
    expect(pixel(out, 40, 39, 49)).toEqual([59, 79, 0, 255])
  })

  it('lays a piece seen at an angle flat, corner to corner', () => {
    const corners = [{ x: 30, y: 10 }, { x: 70, y: 10 }, { x: 90, y: 90 }, { x: 10, y: 90 }]
    const out = layFlat(source, corners, 200, 200)
    const at = (x, y) => pixel(out, 200, x, y).slice(0, 2)
    for (const [spot, corner] of [[at(0, 0), [30, 10]], [at(199, 0), [70, 10]], [at(199, 199), [90, 90]], [at(0, 199), [10, 90]]]) {
      spot.forEach((v, i) => expect(Math.abs(v - corner[i])).toBeLessThanOrEqual(1))
    }
  })

  it('leaves out what lies outside the piece asked for', () => {
    const only = [{ x: 20, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 80 }, { x: 20, y: 80 }]
    const out = layFlat(source, wholePhoto(100, 100), 100, 100, only)
    expect(pixel(out, 100, 10, 50)).toEqual([255, 255, 255, 255])
    expect(pixel(out, 100, 50, 50)).toEqual([50, 50, 0, 255])
  })

  it('is white outside the photo', () => {
    const out = layFlat(source, grow(wholePhoto(100, 100), 0.1), 120, 120)
    expect(pixel(out, 120, 0, 0)).toEqual([255, 255, 255, 255])
    expect(pixel(out, 120, 60, 60)[2]).toBe(0)
  })
})

it('measures, grows and turns a piece around its centre', () => {
  const corners = wholePhoto(100, 200)
  expect(flatSize(corners)).toEqual({ width: 100, height: 200 })
  expect(grow(corners, 0.1)[0]).toEqual({ x: -10, y: -20 })
  expect(turn(corners, 0)).toBe(corners)
})

it.each([-9, 4, 9])('still holds everything after a turn of %s degrees', (tilt) => {
  const [width, height] = [150, 200]
  const turned = turn(wholePhoto(width, height), (tilt * Math.PI) / 180)
  const [a, b] = turned
  expect(degrees(Math.atan2(b.y - a.y, b.x - a.x))).toBeCloseTo(tilt)
  for (const { x, y } of wholePhoto(width, height)) {
    turned.forEach((from, i) => {
      const to = turned[(i + 1) % 4]
      expect((to.x - from.x) * (y - from.y) - (to.y - from.y) * (x - from.x)).toBeGreaterThan(-0.01)
    })
  }
})

describe('printTilt', () => {
  function lines(tilt) {
    const [width, height] = [300, 400]
    const ink = new Uint8ClampedArray(width * height).fill(255)
    const slope = Math.tan((tilt * Math.PI) / 180)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const row = y - x * slope
        if (row > 30 && row < 370 && ((Math.round(row) % 20) + 20) % 20 < 8 && x % 9 < 5) ink[y * width + x] = 0
      }
    }
    return printTilt(ink, width, height)
  }

  it.each([-6, -1.5, 3, 8])('finds lines leaning %s degrees', (tilt) => {
    expect(Math.abs(degrees(lines(tilt)) - tilt)).toBeLessThan(0.4)
  })

  it('leaves level lines and empty pictures alone', () => {
    expect(lines(0)).toBe(0)
    expect(printTilt(new Uint8ClampedArray(10000).fill(255), 100, 100)).toBe(0)
  })
})
