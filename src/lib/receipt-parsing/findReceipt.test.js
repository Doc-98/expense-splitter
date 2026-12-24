import { describe, expect, it } from 'vitest'
import { findReceipt } from './findReceipt'

const W = 200
const H = 260

// A photo painted from a function giving each pixel's [r, g, b].
function photo(paint) {
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rgba.set(paint(x, y), (y * W + x) * 4)
  return rgba
}
const WOOD = [90, 64, 48]
const PAPER = [245, 243, 238]
const PINE = [205, 185, 154]
const within = (x, y, [left, top, right, bottom]) => x >= left && x < right && y >= top && y < bottom
const print = (x, y) => y % 10 < 3 && x % 7 < 4

const find = (paint) =>
  findReceipt(photo(paint), W, H)?.map(({ x, y }) => [Math.round(x), Math.round(y)]) ?? null

function expectCorners(corners, expected, slack = 3) {
  expect(corners).not.toBeNull()
  corners.flat().forEach((value, i) => expect(Math.abs(value - expected.flat()[i])).toBeLessThanOrEqual(slack))
}
const BOX = [50, 30, 150, 230]
const BOX_CORNERS = [[50, 30], [150, 30], [150, 230], [50, 230]]
const paper = (x, y) => (within(x, y, BOX) ? (print(x, y) && within(x, y, [60, 40, 140, 220]) ? [40, 40, 40] : PAPER) : null)

describe('findReceipt', () => {
  it('finds printed paper on a darker table', () => {
    expectCorners(find((x, y) => paper(x, y) || WOOD), BOX_CORNERS)
  })

  it('finds it on pale wood lit from one side', () => {
    const lit = (fade) => find((x, y) => (paper(x, y) || PINE).map((v) => v * (1 - (x + y) / fade)))
    expectCorners(lit(2500), BOX_CORNERS)
    expect(lit(1000)).toBeNull() // lit table as bright as shaded paper: too close to call
  })

  it('follows a turned receipt', () => {
    const angle = (12 * Math.PI) / 180
    const corners = find((x, y) => {
      const [dx, dy] = [x - 100, y - 130]
      const u = dx * Math.cos(angle) + dy * Math.sin(angle)
      const v = dy * Math.cos(angle) - dx * Math.sin(angle)
      return Math.abs(u) < 40 && Math.abs(v) < 85 ? PAPER : WOOD
    })
    expectCorners(corners, [[79, 39], [157, 55], [121, 221], [43, 205]], 4)
  })

  it('keeps the half that lies in shadow', () => {
    expectCorners(find((x, y) => (paper(x, y) || WOOD).map((v) => (y > 130 ? v * 0.5 : v))), BOX_CORNERS)
  })

  it.each([0.08, 0.1, 0.12, 0.2, 0.4])('keeps a shaded end, %s of the receipt', (share) => {
    const from = 230 - 200 * share
    expectCorners(find((x, y) => (paper(x, y) || WOOD).map((v) => (y > from ? v * 0.5 : v))), BOX_CORNERS)
  })

  it('never keeps just one of two that could be the receipt', () => {
    const two = [[15, 30, 90, 230], [110, 30, 185, 230]]
    expectCorners(find((x, y) => (two.some((box) => within(x, y, box)) ? PAPER : WOOD)), [[15, 30], [185, 30], [185, 230], [15, 230]])
    const sheetAndReceipt = [[75, 15, 190, 130], [15, 150, 65, 250]]
    expect(find((x, y) => (sheetAndReceipt.some((box) => within(x, y, box)) ? PAPER : WOOD))).toBeNull()
  })

  it('keeps both sides of a dark band across the paper', () => {
    expectCorners(find((x, y) => (within(x, y, [50, 120, 150, 132]) ? [15, 15, 15] : paper(x, y) || WOOD)), BOX_CORNERS)
  })

  it('leaves the photo whole when nothing stands out', () => {
    expect(find(() => PAPER)).toBeNull() // paper on a white table, or filling the photo
    expect(find((x) => PINE.map((v) => v * (1 - x / 400)))).toBeNull() // light fading over a bare table
    expect(find((x, y) => (within(x, y, [90, 90, 110, 110]) ? PAPER : WOOD))).toBeNull() // too small
    expect(find((x, y) => (within(x, y, [20, 20, 180, 60]) || within(x, y, [20, 20, 60, 240]) ? PAPER : WOOD))).toBeNull() // not a rectangle
  })
})
