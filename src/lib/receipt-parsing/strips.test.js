import { expect, it } from 'vitest'
import { cutStrips, stripEnds } from './strips'

const WIDTH = 100
// White, with black rows where `isInk(y)`.
function picture(height, isInk) {
  const rgba = new Uint8ClampedArray(WIDTH * height * 4).fill(255)
  for (let y = 0; y < height; y++) if (isInk(y)) rgba.fill(0, y * WIDTH * 4, (y + 1) * WIDTH * 4)
  return rgba
}
const line = (y) => y % 20 < 10 // a row of print every 20

it('cuts only between two lines of print', () => {
  const ends = stripEnds(picture(400, line), WIDTH, 400)
  expect(ends.length).toBeGreaterThan(3)
  expect(ends.at(-1)).toBe(400)
  for (const end of ends.slice(0, -1)) {
    for (let y = end - 4; y <= end + 4; y++) expect(line(y)).toBe(false)
  }
})

it('leaves it in one piece when there is nowhere to cut, or it is short', () => {
  expect(stripEnds(picture(400, () => true), WIDTH, 400)).toEqual([400])
  expect(stripEnds(picture(60, line), WIDTH, 60)).toEqual([60])
})

it('loses nothing, and leaves white around each strip', () => {
  const strips = cutStrips(picture(400, line), WIDTH, 400)
  const inkRows = strips.map(({ pixels, height }) => {
    expect(pixels.length).toBe(WIDTH * height * 4)
    const rows = Array.from({ length: height }, (_, y) => pixels[y * WIDTH * 4] === 0)
    expect([...rows.slice(0, 20), ...rows.slice(-20)]).not.toContain(true)
    return rows.filter(Boolean).length
  })
  expect(inkRows.reduce((a, b) => a + b)).toBe(200)
})
