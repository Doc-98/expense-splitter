import { afterEach, describe, expect, it, vi } from 'vitest'
import { listScanServices, parseReceipt, preferredScanServiceId } from './index'
import { getReceiptSettings, setReceiptSettings } from '../receiptSettings'
import { spatialStrategy } from './strategies/spatialStrategy'
import { ollamaStrategy } from './strategies/ollamaStrategy'
import { preparePhotoForAi } from './preprocessImage'

vi.mock('./preprocessImage', () => ({ preparePhotoForAi: vi.fn(async () => ({ base64: 'cut out', mediaType: 'image/jpeg' })) }))

const byId = (services, id) => services.find((s) => s.id === id)

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('listScanServices', () => {
  it('marks the services with no key as not set up', () => {
    const before = listScanServices('image/jpeg')
    expect(before.map((s) => s.id)).toEqual(['gemini', 'claude', 'ollama', 'spatial'])
    expect(byId(before, 'gemini').ready).toBe(false)
    expect(byId(before, 'spatial').ready).toBe(true)
    setReceiptSettings({ geminiApiKey: 'test-key' })
    expect(byId(listScanServices('image/jpeg'), 'gemini').ready).toBe(true)
  })

  it('says which services cannot read a PDF or a text file', () => {
    const problems = (type) => Object.fromEntries(listScanServices(type).map((s) => [s.id, Boolean(s.problem)]))
    expect(problems('image/png')).toEqual({ gemini: false, claude: false, ollama: false, spatial: false })
    expect(problems('application/pdf')).toEqual({ gemini: false, claude: false, ollama: true, spatial: false })
    expect(problems('text/html')).toEqual({ gemini: false, claude: false, ollama: true, spatial: true })
    // Being set up is a separate matter from the kind of file.
    expect(byId(listScanServices('text/html'), 'spatial').ready).toBe(true)
  })
})

describe('preferredScanServiceId', () => {
  it('starts on the last one used, then the one in Scan settings, then Free OCR', () => {
    expect(preferredScanServiceId(listScanServices())).toBe('spatial')
    setReceiptSettings({ strategyId: 'ollama' })
    expect(preferredScanServiceId(listScanServices())).toBe('ollama')
    setReceiptSettings({ lastScanStrategyId: 'spatial' })
    expect(preferredScanServiceId(listScanServices())).toBe('spatial')
  })

  it('skips one that is not set up or cannot read the file', () => {
    setReceiptSettings({ lastScanStrategyId: 'gemini', strategyId: 'ollama' })
    expect(preferredScanServiceId(listScanServices('application/pdf'))).toBe('spatial')
    expect(preferredScanServiceId(listScanServices('text/plain'))).toBeNull()
  })
})

describe('parseReceipt', () => {
  it('shows the service how items were filed before, and files the same ones the same way', async () => {
    const past = [{ name: 'Milk', category: 'Food', sure: true }]
    const parse = vi.spyOn(ollamaStrategy, 'parse').mockResolvedValue({ items: [{ name: 'MILK', category: 'Home' }], total: 2 })
    setReceiptSettings({ strategyId: 'ollama' })
    const { items } = await parseReceipt('x', 'image/png', null, ['Food', 'Home'], null, { past })
    expect(items).toMatchObject([{ name: 'Milk', category: 'Food' }])
    expect(parse.mock.calls[0][4].examples).toEqual([{ name: 'Milk', category: 'Food' }])
  })

  it("gives the group's own name first, and files the item as it was under either name", async () => {
    vi.spyOn(spatialStrategy, 'parse').mockImplementation(async (a, b, c, d, { onItems }) => {
      onItems([{ name: 'PANE BIO' }])
      return { items: [{ name: 'FR R0SSA' }, { name: 'PANE BIO' }], total: 2 }
    })
    const onItems = vi.fn()
    const renames = Promise.resolve(new Map([['fr rossa', 'Frutti rossi']]))
    const past = [{ name: 'Fr r0ssa', category: 'Food', sure: true }]
    const { items } = await parseReceipt('x', 'image/png', null, ['Food'], 'spatial', { renames, past, onItems })
    expect(items).toMatchObject([
      { name: 'Frutti rossi', printed: 'FR R0SSA', suggested: false, category: 'Food' },
      { name: 'Pane bio', printed: 'PANE BIO', suggested: false },
    ])
    expect(onItems.mock.calls[0][0][0].name).toBe('Pane bio')
  })

  it('uses the service asked for, without changing the one in Scan settings', async () => {
    const spatial = vi.spyOn(spatialStrategy, 'parse').mockResolvedValue({ items: [{ name: 'Milk' }], total: 2 })
    const ollama = vi.spyOn(ollamaStrategy, 'parse').mockResolvedValue({ items: [{ name: 'Bread' }], total: null })
    setReceiptSettings({ strategyId: 'ollama' })
    expect(await parseReceipt('x', 'image/png', null, [], 'spatial')).toMatchObject({ items: [{ name: 'Milk' }], total: 2 })
    expect(ollama).not.toHaveBeenCalled()
    expect(getReceiptSettings().strategyId).toBe('ollama')
    expect((await parseReceipt('x', 'image/png')).items).toMatchObject([{ name: 'Bread' }])
    expect(spatial).toHaveBeenCalledTimes(1)
  })

  it('gives the AI services the receipt cut out of a photo, or the photo itself when that fails', async () => {
    const ollama = vi.spyOn(ollamaStrategy, 'parse').mockResolvedValue({ items: [], total: null })
    const spatial = vi.spyOn(spatialStrategy, 'parse').mockResolvedValue({ items: [], total: null })
    const sent = (parse) => parse.mock.lastCall.slice(0, 2)
    await parseReceipt('photo', 'image/png', null, [], 'ollama')
    expect(sent(ollama)).toEqual(['cut out', 'image/jpeg'])
    preparePhotoForAi.mockRejectedValueOnce(new Error('cannot open it'))
    await parseReceipt('photo', 'image/tiff', null, [], 'ollama')
    expect(sent(ollama)).toEqual(['photo', 'image/tiff'])
    await parseReceipt('pdf', 'application/pdf', null, [], 'ollama')
    expect(sent(ollama)).toEqual(['pdf', 'application/pdf'])
    await parseReceipt('photo', 'image/png', null, [], 'spatial') // Free OCR does its own
    expect(sent(spatial)).toEqual(['photo', 'image/png'])
  })
})
