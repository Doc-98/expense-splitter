import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mayBeHeic, readablePhoto, receiptData } from './readablePhoto'

const { heicTo } = vi.hoisted(() => ({ heicTo: vi.fn() }))
vi.mock('heic-to', () => ({ heicTo }))

const heic = (name = 'IMG_1.HEIC', type = 'image/heic') => new File(['\0\0\0\x18ftypheic....'], name, { type })
const bitmap = () => ({ width: 6000, height: 8000, close: vi.fn() })
let canvas

beforeEach(() => {
  heicTo.mockReset().mockImplementation(async () => bitmap())
  vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('cannot decode')))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (done, type) {
    canvas = this
    done(new Blob(['jpeg'], { type }))
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('readablePhoto', () => {
  it('leaves other files as they are', async () => {
    const files = [
      new File(['x'], 'a.jpg', { type: 'image/jpeg' }),
      new File(['x'], 'a.pdf', { type: 'application/pdf' }),
      new File(['a plain photo'], 'photo', { type: '' }),
    ]
    for (const file of files) expect(await readablePhoto(file)).toBe(file)
    expect(files.map(mayBeHeic)).toEqual([false, false, true])
    expect(heicTo).not.toHaveBeenCalled()
  })

  it.each([
    ['one with its type', heic()],
    ['one the browser has no type for', heic('IMG_1.HEIC', '')],
    ['one with no name to go by', heic('image', '')],
  ])('turns a HEIC photo into a JPEG: %s', async (_, file) => {
    const photo = await readablePhoto(file)
    expect(photo.type).toBe('image/jpeg')
    expect(photo.name).toMatch(/^(IMG_1|image)\.jpg$/)
    expect([canvas.width, canvas.height]).toEqual([3000, 4000])
  })

  it('converts it once, however many ask', async () => {
    const file = heic()
    const [preview, scan] = await Promise.all([readablePhoto(file), receiptData(file)])
    expect(preview.type).toBe('image/jpeg')
    expect(scan).toEqual({ base64: btoa('jpeg'), mediaType: 'image/jpeg' })
    expect(heicTo).toHaveBeenCalledTimes(1)
  })

  it('lets the browser open it when it can', async () => {
    createImageBitmap.mockResolvedValue(bitmap())
    expect((await readablePhoto(heic())).type).toBe('image/jpeg')
    expect(heicTo).not.toHaveBeenCalled()
  })

  it("says so when it can't be opened, and tries again the next time", async () => {
    const file = heic()
    heicTo.mockRejectedValueOnce(new Error('bad file'))
    await expect(readablePhoto(file)).rejects.toThrow("Couldn't open this HEIC photo")
    expect((await readablePhoto(file)).type).toBe('image/jpeg')
  })
})
