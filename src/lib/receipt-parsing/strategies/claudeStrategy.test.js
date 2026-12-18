// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claudeStrategy } from './claudeStrategy'

const { settings } = vi.hoisted(() => ({ settings: { claudeApiKey: 'key', claudeModel: '' } }))
vi.mock('../../receiptSettings', () => ({ getReceiptSettings: () => settings }))

let fetchMock

beforeEach(() => {
  settings.claudeApiKey = 'key'
  settings.claudeModel = ''
  fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      content: [{ type: 'text', text: '```JSON\n{"items":[{"name":"Milk","quantity":1,"unit_price":1.5,"total_price":1.5}]}\n```' }],
    }),
  }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => vi.unstubAllGlobals())

describe('claudeStrategy', () => {
  it('sends the photo ahead of the prompt with room for a long receipt (4096 tokens)', async () => {
    const items = await claudeStrategy.parse('aW1n', 'image/jpeg', undefined, [])
    expect(items).toHaveLength(1)
    expect(items[0].name).toBe('Milk')

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.max_tokens).toBe(4096)
    expect(body.model).toBe('claude-sonnet-5')
    expect(body.messages[0].content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: 'aW1n' },
    })
    expect(body.messages[0].content[1].type).toBe('text')
  })

  it('sends a PDF as a document block, with the configured model', async () => {
    settings.claudeModel = 'claude-custom'
    await claudeStrategy.parse('cGRm', 'application/pdf', undefined, [])
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.model).toBe('claude-custom')
    expect(body.messages[0].content[0].type).toBe('document')
  })

  it('refuses up front without an API key', () => {
    settings.claudeApiKey = ''
    expect(() => claudeStrategy.parse('aW1n', 'image/jpeg')).toThrow(/No Claude API key/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
