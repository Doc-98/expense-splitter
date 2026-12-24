import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AiProviderError,
  callClaude,
  callGemini,
  callOllama,
  DEFAULT_MODELS,
  DEFAULT_TIMEOUT_MS,
  isFatalAiError,
  LONG_TIMEOUT_MS,
} from './aiClients'
import { getReceiptSettings, setReceiptSettings } from './receiptSettings'
import { claudeStrategy } from './receipt-parsing/strategies/claudeStrategy'
import { parseBankStatementPdf } from './bank-statement-parsing'
import { classifyEntries } from './billCategorization'
import { classifierEntry } from './bankStatementEvidence'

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
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  // describeProviderError logs the raw body; keep test output quiet.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('callClaude', () => {
  it('posts a Messages API request and returns the first text block', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ content: [{ type: 'thinking', thinking: '…' }, { type: 'text', text: '{"items":[]}' }] })
    )
    const text = await callClaude({ apiKey: 'k', model: 'm', maxTokens: 123, content: 'hello' })
    expect(text).toBe('{"items":[]}')

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({
      'content-type': 'application/json',
      'x-api-key': 'k',
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    })
    expect(JSON.parse(init.body)).toEqual({ model: 'm', max_tokens: 123, messages: [{ role: 'user', content: 'hello' }] })
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('falls back to the default model', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ content: [] }))
    expect(await callClaude({ apiKey: 'k', maxTokens: 1, content: 'x' })).toBeUndefined()
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe(DEFAULT_MODELS.claude)
  })

  it('turns an error status into an AiProviderError carrying the status', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: { message: 'bad key' } }, { status: 401 }))
    const err = await callClaude({ apiKey: 'k', maxTokens: 1, content: 'x' }).catch((e) => e)
    expect(err).toBeInstanceOf(AiProviderError)
    expect(err.status).toBe(401)
    expect(err.provider).toBe('Claude')
    expect(err.message).toMatch(/rejected your API key/)
  })

  it('reports a network failure in plain words', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const err = await callClaude({ apiKey: 'k', maxTokens: 1, content: 'x' }).catch((e) => e)
    expect(err).toBeInstanceOf(AiProviderError)
    expect(err.status).toBeNull()
    expect(err.message).toBe("Couldn't reach Claude — check your connection and try again.")
  })

  it('reports a timeout as taking too long', async () => {
    const timeout = new DOMException('The operation timed out.', 'TimeoutError')
    fetchMock.mockRejectedValue(timeout)
    const err = await callClaude({ apiKey: 'k', maxTokens: 1, content: 'x', timeoutMs: 5000 }).catch((e) => e)
    expect(err).toBeInstanceOf(AiProviderError)
    expect(err.message).toMatch(/Claude took too long to answer \(over 5 seconds\)/)
  })

  it('lets a caller-initiated abort through unchanged', async () => {
    const abort = new DOMException('Aborted', 'AbortError')
    fetchMock.mockRejectedValue(abort)
    const controller = new AbortController()
    await expect(
      callClaude({ apiKey: 'k', maxTokens: 1, content: 'x', signal: controller.signal })
    ).rejects.toBe(abort)
  })

  it('actually aborts a request that runs past its timeout', async () => {
    vi.useFakeTimers()
    try {
      fetchMock.mockImplementation(
        (_url, { signal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason))
          })
      )
      const pending = callClaude({ apiKey: 'k', maxTokens: 1, content: 'x', timeoutMs: 1000 }).catch((e) => e)
      await vi.advanceTimersByTimeAsync(1001)
      const err = await pending
      expect(err).toBeInstanceOf(AiProviderError)
      expect(err.message).toMatch(/took too long/)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('callGemini', () => {
  it('posts generateContent with JSON output and returns the first part text', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: '[1]' }] } }] }))
    const text = await callGemini({ apiKey: 'g', model: 'gemini-x', parts: [{ text: 'hi' }] })
    expect(text).toBe('[1]')

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent')
    expect(init.headers).toMatchObject({ 'x-goog-api-key': 'g' })
    expect(JSON.parse(init.body)).toEqual({
      contents: [{ parts: [{ text: 'hi' }] }],
      generationConfig: { responseMimeType: 'application/json' },
    })
  })

  it('sets maxOutputTokens only when asked', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}))
    expect(await callGemini({ apiKey: 'g', parts: [], maxOutputTokens: 1000 })).toBeUndefined()
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.generationConfig).toEqual({ responseMimeType: 'application/json', maxOutputTokens: 1000 })
    expect(fetchMock.mock.calls[0][0]).toContain(`/models/${DEFAULT_MODELS.gemini}:generateContent`)
  })

  it('maps a 429 to a fatal rate-limit error', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: { message: 'quota' } }, { status: 429 }))
    const err = await callGemini({ apiKey: 'g', parts: [] }).catch((e) => e)
    expect(err.status).toBe(429)
    expect(err.message).toMatch(/rate limit/)
    expect(isFatalAiError(err)).toBe(true)
  })
})

describe('callOllama', () => {
  it('posts a non-streaming JSON chat to the configured URL, trailing slash trimmed', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ message: { content: '{"ok":true}' } }))
    const text = await callOllama({ baseUrl: 'http://box:11434/', model: 'llava', prompt: 'p', images: ['b64'] })
    expect(text).toBe('{"ok":true}')

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('http://box:11434/api/chat')
    expect(JSON.parse(init.body)).toEqual({
      model: 'llava',
      messages: [{ role: 'user', content: 'p', images: ['b64'] }],
      stream: false,
      format: 'json',
    })
  })

  it('sends no images key for a text-only prompt', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ message: { content: '' } }))
    await callOllama({ prompt: 'p' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('http://localhost:11434/api/chat')
    expect(JSON.parse(init.body).messages[0]).toEqual({ role: 'user', content: 'p' })
    expect(JSON.parse(init.body).model).toBe(DEFAULT_MODELS.ollama)
  })

  it('explains the likely CORS cause when Ollama cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const err = await callOllama({ baseUrl: 'http://box:11434', prompt: 'p' }).catch((e) => e)
    expect(err.message).toMatch(/Could not reach Ollama at http:\/\/box:11434/)
    expect(err.message).toMatch(/OLLAMA_ORIGINS/)
  })

  it('uses the longer timeout by default', async () => {
    expect(LONG_TIMEOUT_MS).toBeGreaterThan(DEFAULT_TIMEOUT_MS)
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
    fetchMock.mockResolvedValue(jsonResponse({ message: { content: '' } }))
    await callOllama({ prompt: 'p' })
    expect(timeoutSpy).toHaveBeenCalledWith(LONG_TIMEOUT_MS)
  })
})

describe('answers that cannot be used', () => {
  const claude = (body) => (fetchMock.mockResolvedValue(jsonResponse(body)), callClaude({ apiKey: 'k', maxTokens: 1, content: 'x' }))
  const gemini = (body) => (fetchMock.mockResolvedValue(jsonResponse(body)), callGemini({ apiKey: 'k', parts: [] }))
  const text = '{"items":[{"name":"Mi'

  it('says so when the answer was cut off, whichever service', async () => {
    await expect(claude({ stop_reason: 'max_tokens', content: [{ type: 'text', text }] })).rejects.toThrow(/Claude's answer was cut off/)
    await expect(gemini({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text }] } }] })).rejects.toThrow(/Gemini's answer was cut off/)
    fetchMock.mockResolvedValue(jsonResponse({ done_reason: 'length', message: { content: text } }))
    await expect(callOllama({ prompt: 'p' })).rejects.toThrow(/Ollama's answer was cut off/)
  })

  it('says so when it was refused or garbled', async () => {
    await expect(claude({ stop_reason: 'refusal', content: [] })).rejects.toThrow(/Claude wouldn't read/)
    await expect(claude({ stop_reason: 'schema_enforcement_failed', content: [{ type: 'text', text }] })).rejects.toThrow(/garbled/)
    await expect(gemini({ promptFeedback: { blockReason: 'SAFETY' } })).rejects.toThrow(/Gemini wouldn't read/)
    await expect(gemini({ candidates: [{ finishReason: 'SAFETY' }] })).rejects.toThrow(/Gemini wouldn't read/)
  })

  it('skips the thinking that can come before a Gemini answer', async () => {
    const parts = [{ text: 'Hmm', thought: true }, { text: '{}' }]
    expect(await gemini({ candidates: [{ finishReason: 'STOP', content: { parts } }] })).toBe('{}')
  })
})

describe('a schema for the answer', () => {
  it('goes to each service in its own field', async () => {
    const schema = { type: 'object' }
    const sent = () => JSON.parse(fetchMock.mock.calls.at(-1)[1].body)
    fetchMock.mockResolvedValue(jsonResponse({}))
    await callClaude({ apiKey: 'k', maxTokens: 1, content: 'x', schema })
    expect(sent().output_config).toEqual({ effort: 'low', format: { type: 'json_schema', schema } })
    await callGemini({ apiKey: 'k', parts: [], schema })
    expect(sent().generationConfig).toEqual({ responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } })
    await callOllama({ prompt: 'p', schema })
    expect(sent().format).toEqual(schema)
  })
})

describe('isFatalAiError', () => {
  it('is true only for provider errors that will repeat with the same settings', () => {
    for (const status of [401, 403, 404, 429]) {
      expect(isFatalAiError(new AiProviderError('x', { status }))).toBe(true)
    }
    for (const status of [500, 503, null]) {
      expect(isFatalAiError(new AiProviderError('x', { status }))).toBe(false)
    }
    expect(isFatalAiError(new Error('offline'))).toBe(false)
    expect(isFatalAiError(Object.assign(new Error('x'), { status: 401 }))).toBe(false)
  })
})

// End to end through the features that use the transport: real settings
// (localStorage, so this file runs under jsdom), real strategies, fetch
// stubbed at the network boundary.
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

  it('Claude receipt strategy sends max_tokens: 16000 and uses the long 180_000ms AbortSignal.timeout', async () => {
    fetchMock.mockResolvedValueOnce(
      makeHttpResponse(200, {
        content: [
          {
            type: 'text',
            text: '{"items":[{"name":"Milk","quantity":1,"line_total":2.5}],"total":2.5}',
          },
        ],
      })
    )

    const { items } = await claudeStrategy.parse('ZmFrZQ==', 'image/jpeg', undefined, ['Groceries'])
    expect(items).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [, init] = fetchMock.mock.calls[0]
    const body = JSON.parse(init.body)
    expect(body.max_tokens).toBe(16000)
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(timeoutSpy).toHaveBeenCalledWith(180_000)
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
