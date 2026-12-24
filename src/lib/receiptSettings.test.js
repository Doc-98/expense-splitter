import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_MODELS } from './aiClients'
import { getReceiptSettings, setReceiptSettings } from './receiptSettings'

const KEY = 'spesa-receipt-settings'
const store = (settings) => localStorage.setItem(KEY, JSON.stringify(settings))

afterEach(() => localStorage.clear())

describe('receipt settings: default models', () => {
  it('replaces the past defaults saved before versions were kept, and nothing else', () => {
    store({ claudeApiKey: 'k', claudeModel: 'claude-sonnet-5', geminiModel: 'gemini-custom' })
    expect(getReceiptSettings()).toMatchObject({ claudeApiKey: 'k', claudeModel: DEFAULT_MODELS.claude, geminiModel: 'gemini-custom' })
  })

  it('keeps an old model somebody types in since', () => {
    setReceiptSettings({ claudeModel: 'claude-sonnet-5' })
    expect(getReceiptSettings().claudeModel).toBe('claude-sonnet-5')
    setReceiptSettings({ ocrLanguage: 'ita' })
    expect(getReceiptSettings().claudeModel).toBe('claude-sonnet-5')
  })

  it('does not save a model that is just the default', () => {
    setReceiptSettings({ claudeApiKey: 'k' })
    const saved = JSON.parse(localStorage.getItem(KEY))
    expect(saved).toMatchObject({ claudeApiKey: 'k', version: 2 })
    expect(saved).not.toHaveProperty('claudeModel')
    expect(saved).not.toHaveProperty('geminiModel')
  })
})
