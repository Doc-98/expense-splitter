// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callClaude, callGemini, callOllama } from './aiClients'

let fetchMock
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// Answers with `text`, cut into pieces that break lines and characters apart.
function answerWith(text, { open = false } = {}) {
  const bytes = new TextEncoder().encode(text)
  const cancel = vi.fn()
  fetchMock.mockImplementation(async (url, { signal }) => {
    const body = new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7))
        if (!open) controller.close()
        signal.addEventListener('abort', () => controller.error(signal.reason))
      },
      cancel,
    })
    return { ok: true, status: 200, body }
  })
  return cancel
}
const sse = (...events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
const bodySent = () => JSON.parse(fetchMock.mock.calls[0][1].body)
const delta = (text) => ({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } })
const stop = (stop_reason) => ({ type: 'message_delta', delta: { stop_reason } })

describe('callClaude, streaming', () => {
  const call = (more) => callClaude({ apiKey: 'k', model: 'm', maxTokens: 1, content: 'x', onText: vi.fn(), ...more })

  it('hands over the text as it grows, and returns all of it', async () => {
    answerWith(
      sse(
        { type: 'message_start', message: { content: [], stop_reason: null } },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hm' } },
        { type: 'ping' },
        delta('{"caffè"'),
        delta(':1}'),
        stop('end_turn'),
        { type: 'message_stop' }
      )
    )
    const onText = vi.fn()
    expect(await call({ onText })).toBe('{"caffè":1}')
    expect(onText.mock.calls).toEqual([['{"caffè"'], ['{"caffè":1}']])
    expect(bodySent().stream).toBe(true)
  })

  it("doesn't take a cut-off or broken answer for a whole one", async () => {
    answerWith(sse(delta('{'), stop('max_tokens')))
    await expect(call()).rejects.toThrow('cut off')
    answerWith(sse(delta('{')))
    await expect(call()).rejects.toThrow('dropped')
  })

  it('reports an error that comes partway, and lets go of the connection', async () => {
    const cancel = answerWith(sse(delta('{'), { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }), { open: true })
    await expect(call()).rejects.toMatchObject({ status: 529, message: expect.stringContaining('overloaded right now') })
    expect(cancel).toHaveBeenCalled()
  })

  it('stops partway when told to', async () => {
    answerWith(sse(delta('{')), { open: true })
    const stopper = new AbortController()
    const onText = vi.fn(() => stopper.abort())
    await expect(call({ onText, signal: stopper.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('says so when time runs out partway', async () => {
    answerWith(sse(delta('{')), { open: true })
    await expect(call({ timeoutMs: 30 })).rejects.toThrow('took too long')
  })
})

describe('callGemini, streaming', () => {
  const call = (onText = vi.fn()) => callGemini({ apiKey: 'k', model: 'm', parts: [], onText })
  const piece = (text, more) => ({ candidates: [{ content: { parts: [{ text }] }, ...more }] })

  it('puts the pieces together', async () => {
    answerWith(sse(piece('{"a"'), { candidates: [{ content: { parts: [{ text: 'hm', thought: true }, { text: ':' }, { text: '1}' }] } }] }, { candidates: [{ finishReason: 'STOP' }] }))
    const onText = vi.fn()
    expect(await call(onText)).toBe('{"a":1}')
    expect(onText.mock.calls).toEqual([['{"a"'], ['{"a":1}']])
    expect(fetchMock.mock.calls[0][0]).toMatch(/m:streamGenerateContent\?alt=sse$/)
  })

  it('tells apart cut off, refused, broken and failed', async () => {
    answerWith(sse(piece('{', { finishReason: 'MAX_TOKENS' })))
    await expect(call()).rejects.toThrow('cut off')
    answerWith(sse({ promptFeedback: { blockReason: 'SAFETY' } }))
    await expect(call()).rejects.toThrow("wouldn't read")
    answerWith(sse(piece('{')))
    await expect(call()).rejects.toThrow('dropped')
    answerWith(sse({ error: { code: 503, message: 'busy' } }))
    await expect(call()).rejects.toMatchObject({ status: 503 })
  })
})

describe('callOllama, streaming', () => {
  const lines = (...events) => events.map((e) => JSON.stringify(e) + '\n').join('')

  it('reads one JSON object a line', async () => {
    answerWith(lines({ message: { content: '{"a"' }, done: false }, { message: { content: ':1}' }, done: false }, { done: true, done_reason: 'stop' }))
    const onText = vi.fn()
    expect(await callOllama({ prompt: 'x', onText })).toBe('{"a":1}')
    expect(onText).toHaveBeenCalledTimes(2)
    expect(bodySent().stream).toBe(true)
  })

  it('says so when something else answers at that address', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => JSON.parse('<html>') })
    await expect(callOllama({ prompt: 'x' })).rejects.toThrow("couldn't be read")
  })

  it('tells apart cut off, broken and failed', async () => {
    answerWith(lines({ message: { content: '{' } }, { done: true, done_reason: 'length' }))
    await expect(callOllama({ prompt: 'x', onText: vi.fn() })).rejects.toThrow('cut off')
    answerWith(lines({ message: { content: '{' } }))
    await expect(callOllama({ prompt: 'x', onText: vi.fn() })).rejects.toThrow('dropped')
    answerWith(lines({ error: 'model crashed' }))
    await expect(callOllama({ prompt: 'x', onText: vi.fn() })).rejects.toThrow('model crashed')
  })
})
