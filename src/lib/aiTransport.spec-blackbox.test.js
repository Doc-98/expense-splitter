import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AiProviderError,
  DEFAULT_MODELS,
  callClaude,
  callGemini,
  callOllama,
  isFatalAiError,
} from './aiClients'
import { getReceiptSettings, setReceiptSettings } from './receiptSettings'
import { claudeStrategy } from './receipt-parsing/strategies/claudeStrategy'
import { parseBankStatementPdf } from './bank-statement-parsing'
import { classifyEntries } from './billCategorization'
import { classifierEntry } from './bankStatementEvidence'

function configureClaude(apiKey = 'sk-ant-test-key') {
  const defaults = getReceiptSettings()
  const patch = { claudeApiKey: apiKey }
  for (const key of Object.keys(defaults)) {
    if (/(strategy|provider|method|mode|engine|backend|service)/i.test(key) && !/(key|model|url|hint|check)/i.test(key)) {
      patch[key] = 'claude'
    }
  }
  setReceiptSettings(patch)
}

function makeHttpResponse(status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(text),
    json: () => Promise.resolve(typeof body === 'string' ? JSON.parse(body) : body),
  }
}

describe('aiClients — public exports, DEFAULT_MODELS & isFatalAiError', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('exports callClaude, callGemini, callOllama, DEFAULT_MODELS, AiProviderError, and isFatalAiError', () => {
    expect(typeof callClaude).toBe('function')
    expect(typeof callGemini).toBe('function')
    expect(typeof callOllama).toBe('function')
    expect(typeof isFatalAiError).toBe('function')
    expect(typeof AiProviderError).toBe('function')
    expect(AiProviderError.prototype).toBeInstanceOf(Error)
    expect(DEFAULT_MODELS).toBeTypeOf('object')
    expect(typeof DEFAULT_MODELS.claude).toBe('string')
    expect(DEFAULT_MODELS.claude.length).toBeGreaterThan(0)
    expect(typeof DEFAULT_MODELS.gemini).toBe('string')
    expect(DEFAULT_MODELS.gemini.length).toBeGreaterThan(0)
    expect(typeof DEFAULT_MODELS.ollama).toBe('string')
    expect(DEFAULT_MODELS.ollama.length).toBeGreaterThan(0)
  })

  it('shares DEFAULT_MODELS with receiptSettings defaults', () => {
    const defaults = getReceiptSettings()
    const values = Object.values(defaults)
    expect(values).toContain(DEFAULT_MODELS.claude)
    expect(values).toContain(DEFAULT_MODELS.gemini)
    expect(values).toContain(DEFAULT_MODELS.ollama)
  })

  it('treats non-AiProviderError errors, network errors, timeouts, and nullish values as non-fatal', () => {
    expect(isFatalAiError(new TypeError('Failed to fetch'))).toBe(false)
    expect(isFatalAiError(new Error('Something went wrong'))).toBe(false)
    expect(isFatalAiError(Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' }))).toBe(false)
    expect(isFatalAiError(Object.assign(new Error('Aborted'), { name: 'AbortError' }))).toBe(false)
    expect(isFatalAiError(Object.assign(new Error('Plain 401'), { status: 401 }))).toBe(false)
    expect(isFatalAiError(null)).toBe(false)
    expect(isFatalAiError(undefined)).toBe(false)
  })
})

describe('aiClients transport — timeouts, max_tokens, AiProviderError & billCategorization', () => {
  let fetchMock
  let timeoutSpy

  beforeEach(() => {
    localStorage.clear()
    configureClaude()
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('Claude receipt strategy sends max_tokens: 4096 and uses the 60_000ms default AbortSignal.timeout', async () => {
    fetchMock.mockResolvedValueOnce(
      makeHttpResponse(200, {
        content: [
          {
            type: 'text',
            text: '{"items":[{"name":"Milk","quantity":1,"unit_price":2.5,"total_price":2.5}]}',
          },
        ],
      })
    )

    const items = await claudeStrategy.parse('ZmFrZQ==', 'image/jpeg', undefined, ['Groceries'])
    expect(items).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [, init] = fetchMock.mock.calls[0]
    const body = JSON.parse(init.body)
    expect(body.max_tokens).toBe(4096)
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(timeoutSpy).toHaveBeenCalledWith(60_000)
  })

  it('propagates abort/timeout errors from Claude receipt strategy instead of swallowing them', async () => {
    const timeoutErr = Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' })
    fetchMock.mockRejectedValueOnce(timeoutErr)

    await expect(claudeStrategy.parse('ZmFrZQ==', 'image/jpeg')).rejects.toThrow()
  })

  it('passes AbortSignal.timeout(180_000) to fetch for bank-statement PDF parsing', async () => {
    fetchMock.mockResolvedValueOnce(
      makeHttpResponse(200, {
        content: [
          {
            type: 'text',
            text: '{"transactions":[{"date":"2026-04-01","description":"Cafe","amount":4.5,"direction":"debit"}]}',
          },
        ],
      })
    )

    const txs = await parseBankStatementPdf('JVBERi0xLjQK')
    expect(txs).toHaveLength(1)
    expect(timeoutSpy).toHaveBeenCalledWith(180_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, init] = fetchMock.mock.calls[0]
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it.each([401, 403, 404, 429])(
    'throws AiProviderError with .status = %i (and isFatalAiError === true) on fatal provider responses',
    async (status) => {
      fetchMock.mockResolvedValueOnce(
        makeHttpResponse(status, { error: { message: `Provider status ${status}` } })
      )

      let caught
      try {
        await parseBankStatementPdf('JVBERi0xLjQK')
      } catch (err) {
        caught = err
      }

      expect(caught).toBeInstanceOf(Error)
      expect(caught).toBeInstanceOf(AiProviderError)
      expect(caught.status).toBe(status)
      expect(isFatalAiError(caught)).toBe(true)
    }
  )

  it.each([400, 408, 500, 502, 503])(
    'throws AiProviderError with .status = %i (and isFatalAiError === false) on non-fatal provider errors',
    async (status) => {
      fetchMock.mockResolvedValueOnce(
        makeHttpResponse(status, { error: { message: `Server error ${status}` } })
      )

      let caught
      try {
        await parseBankStatementPdf('JVBERi0xLjQK')
      } catch (err) {
        caught = err
      }

      expect(caught).toBeInstanceOf(Error)
      expect(caught).toBeInstanceOf(AiProviderError)
      expect(caught.status).toBe(status)
      expect(isFatalAiError(caught)).toBe(false)
    }
  )

  it('passes the 60_000ms default AbortSignal.timeout to fetch for bill categorization', async () => {
    fetchMock.mockResolvedValueOnce(
      makeHttpResponse(200, {
        content: [{ type: 'text', text: '{"Whole Foods Market": "Groceries"}' }],
      })
    )

    const entry = classifierEntry(
      { date: '2026-04-01', description: 'Whole Foods Market', amount: 42.5, direction: 'debit' },
      null
    )
    await classifyEntries([entry], ['Groceries', 'Dining'])

    expect(timeoutSpy).toHaveBeenCalledWith(60_000)
    const [, init] = fetchMock.mock.calls[0]
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it.each([401, 403, 404, 429])(
    'billCategorization rethrows fatal HTTP %i errors instead of silently returning empty classifications',
    async (status) => {
      fetchMock.mockResolvedValue(
        makeHttpResponse(status, { error: { message: `Fatal ${status}` } })
      )

      const entry = classifierEntry(
        { date: '2026-04-01', description: 'Corner Bakery', amount: 6.5, direction: 'debit' },
        null
      )

      let caught
      try {
        await classifyEntries([entry], ['Groceries', 'Dining'])
      } catch (err) {
        caught = err
      }

      expect(caught).toBeInstanceOf(Error)
      expect(caught).toBeInstanceOf(AiProviderError)
      expect(caught.status).toBe(status)
      expect(isFatalAiError(caught)).toBe(true)
    }
  )

  it.each([500, 503])(
    'billCategorization still handles non-fatal HTTP %i batch failures gracefully without crashing',
    async (status) => {
      fetchMock.mockResolvedValue(
        makeHttpResponse(status, { error: { message: `Transient ${status}` } })
      )

      const entry = classifierEntry(
        { date: '2026-04-01', description: 'Corner Bakery', amount: 6.5, direction: 'debit' },
        null
      )

      const result = await classifyEntries([entry], ['Groceries', 'Dining'])
      expect(result).toBeDefined()
    }
  )

  it('billCategorization handles transient network errors gracefully without crashing', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

    const entry = classifierEntry(
      { date: '2026-04-01', description: 'Corner Bakery', amount: 6.5, direction: 'debit' },
      null
    )

    const result = await classifyEntries([entry], ['Groceries', 'Dining'])
    expect(result).toBeDefined()
  })
})
