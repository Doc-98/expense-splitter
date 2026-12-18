// @vitest-environment node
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
