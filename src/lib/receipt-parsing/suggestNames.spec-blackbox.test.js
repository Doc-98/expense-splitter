import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { namingServiceName, suggestNames } from './suggestNames'
import { setReceiptSettings } from '../receiptSettings'

let fetchMock

beforeEach(() => {
  localStorage.clear()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('namingServiceName (brief 25)', () => {
  it('returns null when no AI service is configured', () => {
    expect(namingServiceName()).toBeNull()
  })

  it('returns the configured AI service name', () => {
    setReceiptSettings({ geminiApiKey: 'test-gemini' })
    expect(namingServiceName()).toBe('Google Gemini')

    localStorage.clear()
    setReceiptSettings({ claudeApiKey: 'test-claude' })
    expect(namingServiceName()).toBe('Anthropic Claude')
  })
})

describe('suggestNames (brief 25–27)', () => {
  it('sends only the printed texts and returns suggestions in order', async () => {
    setReceiptSettings({ geminiApiKey: 'test-gemini' })
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify(['Pomodori ciliegini', 'Latte 2L', 'LATTE']) }],
            },
          },
        ],
      }),
    })

    const input = ['POMOD. CILIEG.', 'LATTE', 'LATTE']
    const result = await suggestNames(input)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const bodyText = fetchMock.mock.calls[0][1].body
    expect(bodyText).toContain('POMOD. CILIEG.')
    expect(bodyText).toContain('LATTE')
    expect(bodyText).not.toContain('inlineData')
    expect(bodyText).not.toContain('inline_data')

    // Valid suggestion kept, number-inventing suggestion dropped, unchanged suggestion dropped
    expect(result).toHaveLength(3)
    expect(result[0]).toBe('Pomodori ciliegini')
    expect(result[1]).toBeNull()
    expect(result[2]).toBeNull()
  })

  it('rejects when the AI service fails so the caller can show the error and retry', async () => {
    setReceiptSettings({ geminiApiKey: 'test-gemini' })
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: { message: 'Service unavailable' } }),
      text: async () => JSON.stringify({ error: { message: 'Service unavailable' } }),
    })

    await expect(suggestNames(['POMOD. CILIEG.'])).rejects.toThrow()
  })

  it('handles an empty list without calling the service', async () => {
    setReceiptSettings({ geminiApiKey: 'test-gemini' })
    const result = await suggestNames([])
    expect(result).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
