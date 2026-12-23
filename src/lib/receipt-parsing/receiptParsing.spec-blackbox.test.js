import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listScanServices, parseReceipt } from './index'
import { getReceiptSettings, setReceiptSettings } from '../receiptSettings'

let fetchMock

function jsonResponse(body, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }
}

beforeEach(() => {
  localStorage.clear()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('listScanServices (black-box)', () => {
  it('lists every scan service with the expected shape for an image', () => {
    const services = listScanServices('image/jpeg')
    expect(Array.isArray(services)).toBe(true)
    expect(services.length).toBeGreaterThanOrEqual(3)

    for (const service of services) {
      expect(service).toEqual(
        expect.objectContaining({
          id: expect.any(String),
          name: expect.any(String),
          description: expect.any(String),
          ready: expect.any(Boolean),
        })
      )
      expect('badge' in service).toBe(true)
      expect('problem' in service).toBe(true)
    }

    const freeOcr = services.find((s) => /ocr|free/i.test(`${s.id} ${s.name}`))
    const claude = services.find((s) => /claude/i.test(`${s.id} ${s.name}`))
    const gemini = services.find((s) => /gemini/i.test(`${s.id} ${s.name}`))

    expect(freeOcr).toBeDefined()
    expect(freeOcr.ready).toBe(true)
    expect(freeOcr.problem).toBeFalsy()

    expect(claude).toBeDefined()
    expect(claude.ready).toBe(false)

    expect(gemini).toBeDefined()
    expect(gemini.ready).toBe(false)
  })

  it('marks Claude ready for images and PDFs once an API key is configured', () => {
    setReceiptSettings({ claudeApiKey: 'sk-ant-test-key' })

    const forImage = listScanServices('image/jpeg').find((s) => /claude/i.test(`${s.id} ${s.name}`))
    const forPdf = listScanServices('application/pdf').find((s) => /claude/i.test(`${s.id} ${s.name}`))

    expect(forImage.ready).toBe(true)
    expect(forImage.problem).toBeFalsy()
    expect(forPdf.ready).toBe(true)
    expect(forPdf.problem).toBeFalsy()
  })

  it('disables image-only services with an explanation for PDFs', () => {
    setReceiptSettings({ claudeApiKey: 'sk-ant-test-key', geminiApiKey: 'gem-test-key' })
    const services = listScanServices('application/pdf')

    const freeOcr = services.find((s) => /ocr|free/i.test(`${s.id} ${s.name}`))
    const ollama = services.find((s) => /ollama/i.test(`${s.id} ${s.name}`))
    const claude = services.find((s) => /claude/i.test(`${s.id} ${s.name}`))
    const gemini = services.find((s) => /gemini/i.test(`${s.id} ${s.name}`))

    expect(freeOcr.ready).toBe(false)
    expect(typeof freeOcr.problem).toBe('string')
    expect(freeOcr.problem.trim().length).toBeGreaterThan(0)

    if (ollama) {
      expect(ollama.ready).toBe(false)
      expect(typeof ollama.problem).toBe('string')
      expect(ollama.problem.trim().length).toBeGreaterThan(0)
    }

    expect(claude.ready).toBe(true)
    expect(gemini.ready).toBe(true)
  })

  it('disables image-only services with an explanation for plain text receipts', () => {
    setReceiptSettings({ claudeApiKey: 'sk-ant-test-key', geminiApiKey: 'gem-test-key' })
    const services = listScanServices('text/plain')

    const freeOcr = services.find((s) => /ocr|free/i.test(`${s.id} ${s.name}`))
    const ollama = services.find((s) => /ollama/i.test(`${s.id} ${s.name}`))
    const claude = services.find((s) => /claude/i.test(`${s.id} ${s.name}`))
    const gemini = services.find((s) => /gemini/i.test(`${s.id} ${s.name}`))

    expect(freeOcr.ready).toBe(false)
    expect(freeOcr.problem?.trim().length).toBeGreaterThan(0)

    if (ollama) {
      expect(ollama.ready).toBe(false)
      expect(ollama.problem?.trim().length).toBeGreaterThan(0)
    }

    expect(claude.ready).toBe(true)
    expect(gemini.ready).toBe(true)
  })
})

describe('parseReceipt with explicit strategyId (black-box)', () => {
  it('uses the chosen service without changing Scan settings default strategy', async () => {
    setReceiptSettings({ claudeApiKey: 'sk-ant-test-key' })
    const beforeSettings = getReceiptSettings()
    const claudeService = listScanServices('image/jpeg').find((s) => /claude/i.test(`${s.id} ${s.name}`))
    expect(claudeService).toBeDefined()

    fetchMock.mockResolvedValue(
      jsonResponse({
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              items: [{ name: 'Milk', unit_price: 2.5, quantity: 1, category: 'Groceries' }],
            }),
          },
        ],
      })
    )

    const result = await parseReceipt(btoa('receipt'), 'image/jpeg', vi.fn(), ['Groceries'], claudeService.id)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toContain('api.anthropic.com')
    expect(result.items).toEqual([
      expect.objectContaining({
        name: 'Milk',
        unit_price: 2.5,
        quantity: 1,
      }),
    ])
    expect(getReceiptSettings()).toEqual(beforeSettings)
  })
})
