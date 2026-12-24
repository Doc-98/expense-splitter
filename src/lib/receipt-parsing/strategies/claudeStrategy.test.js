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
      content: [{ type: 'text', text: '```JSON\n{"items":[{"name":"Milk","quantity":3,"line_total":1}],"total":1}\n```' }],
    }),
  }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => vi.unstubAllGlobals())

describe('claudeStrategy', () => {
  it('sends the photo ahead of the prompt with room for a long receipt and the shape to answer in', async () => {
    expect(await claudeStrategy.parse('aW1n', 'image/jpeg', undefined, [])).toEqual({
      items: [{ name: 'Milk', quantity: 3, unit_price: 0.33, total_price: 1 }],
      total: 1,
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.max_tokens).toBe(16000)
    expect(body.output_config).toMatchObject({ effort: 'low', format: { type: 'json_schema' } })
    expect(body.model).toBe('claude-sonnet-5-6')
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
    expect(body.output_config.effort).toBeUndefined()
    expect(body.messages[0].content[0].type).toBe('document')
  })

  it('refuses up front without an API key', () => {
    settings.claudeApiKey = ''
    expect(() => claudeStrategy.parse('aW1n', 'image/jpeg')).toThrow(/No Claude API key/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
