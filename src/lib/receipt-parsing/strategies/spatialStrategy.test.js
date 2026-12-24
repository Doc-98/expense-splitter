import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runSpatialOCR } from './spatialStrategy'
import { preprocessImageForOcr } from '../preprocessImage'

// What Tesseract reads off each picture, by its (made-up) base64.
const { pages, recognize, terminate, hooks } = vi.hoisted(() => ({ pages: {}, recognize: vi.fn(), terminate: vi.fn(), hooks: {} }))
vi.mock('tesseract.js', () => ({
  createWorker: async (language, engine, { logger }) => {
    hooks.logger = logger
    return { recognize, terminate }
  },
}))
vi.mock('../preprocessImage', () => ({ preprocessImageForOcr: vi.fn() }))

const page = (...rows) => ({
  blocks: [{ paragraphs: [{ lines: rows.map((row) => ({ words: row.split(' ').map((text, i) => ({ text, bbox: { x0: i * 50 } })) })) }] }],
})
const names = ({ items }) => items.map((item) => item.name)

beforeEach(() => {
  vi.clearAllMocks()
  recognize.mockImplementation(async (url) => {
    hooks.logger({ status: 'recognizing text', progress: 1 })
    return { data: pages[url.split(',')[1]] }
  })
  preprocessImageForOcr.mockImplementation(async (base64, mediaType, { whole } = {}) => ({
    base64: whole ? 'whole' : 'cut',
    mediaType: 'image/png',
    cut: !whole,
  }))
})

describe('runSpatialOCR', () => {
  it('reads the receipt cut out of the photo, once', async () => {
    pages.cut = page('LATTE 3,00', 'PANE 2,00', 'TOTALE 5,00')
    expect(names(await runSpatialOCR('photo', 'image/jpeg', 'ita'))).toEqual(['LATTE', 'PANE'])
    expect(recognize).toHaveBeenCalledTimes(1)
    expect(terminate).toHaveBeenCalled()
  })

  it('reads the whole photo when the cut seems to have lost something', async () => {
    pages.cut = page('LATTE 3,00')
    pages.whole = page('LATTE 3,00', 'PANE 2,00', 'TOTALE 5,00')
    const progress = vi.fn()
    const reading = await runSpatialOCR('photo', 'image/jpeg', 'ita', progress)
    expect(names(reading)).toEqual(['LATTE', 'PANE'])
    expect(reading.total).toBe(5)
    const steps = progress.mock.calls.flat()
    expect(steps).toEqual([...steps].sort((a, b) => a - b)) // never goes back
    expect(steps.at(-1)).toBeCloseTo(1)
  })

  it('keeps the cut one unless the whole photo is clearly better', async () => {
    pages.cut = page('LATTE 3,00', 'PANE 2,00')
    pages.whole = page('xx LATTE 3,00', 'zz PANE 7,00')
    expect(names(await runSpatialOCR('photo', 'image/jpeg', 'ita'))).toEqual(['LATTE', 'PANE'])
  })

  it('takes the total from the whole photo when only that one has it', async () => {
    pages.cut = page('LATTE 3,00', 'PANE 2,00')
    pages.whole = page('xx LATTE 3,00', 'zz PANE 7,00', 'TOTALE 5,00')
    const reading = await runSpatialOCR('photo', 'image/jpeg', 'ita')
    expect(names(reading)).toEqual(['LATTE', 'PANE'])
    expect(reading.total).toBe(5)
  })

  it('keeps what it has when the second reading breaks', async () => {
    pages.cut = page('LATTE 3,00')
    pages.whole = undefined
    expect(names(await runSpatialOCR('photo', 'image/jpeg', 'ita'))).toEqual(['LATTE'])
  })

  it("doesn't read again over one misread price", async () => {
    pages.cut = page('LATTE 3,00', 'PANE 1,80', 'TOTALE 5,00')
    await runSpatialOCR('photo', 'image/jpeg', 'ita')
    expect(recognize).toHaveBeenCalledTimes(1)
  })

  it('reads the original when it could not be prepared', async () => {
    preprocessImageForOcr.mockRejectedValue(new Error('no canvas'))
    pages.photo = page('LATTE 3,00')
    expect(names(await runSpatialOCR('photo', 'image/jpeg', 'ita'))).toEqual(['LATTE'])
  })
})
