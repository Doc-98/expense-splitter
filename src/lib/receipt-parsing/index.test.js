import { afterEach, describe, expect, it, vi } from 'vitest'
import { listScanServices, parseReceipt, preferredScanServiceId } from './index'
import { getReceiptSettings, setReceiptSettings } from '../receiptSettings'
import { spatialStrategy } from './strategies/spatialStrategy'
import { ollamaStrategy } from './strategies/ollamaStrategy'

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
  it('uses the service asked for, without changing the one in Scan settings', async () => {
    const spatial = vi.spyOn(spatialStrategy, 'parse').mockResolvedValue({ items: [{ name: 'Milk' }], total: 2 })
    const ollama = vi.spyOn(ollamaStrategy, 'parse').mockResolvedValue({ items: [{ name: 'Bread' }], total: null })
    setReceiptSettings({ strategyId: 'ollama' })
    expect(await parseReceipt('x', 'image/png', null, [], 'spatial')).toMatchObject({ items: [{ name: 'Milk' }], total: 2 })
    expect(ollama).not.toHaveBeenCalled()
    expect(getReceiptSettings().strategyId).toBe('ollama')
    expect((await parseReceipt('x', 'image/png')).items).toEqual([{ name: 'Bread' }])
    expect(spatial).toHaveBeenCalledTimes(1)
  })
})
