import { afterEach, expect, it, vi } from 'vitest'
import { callClaude, callGemini } from '../aiClients'
import { setReceiptSettings } from '../receiptSettings'
import { buildNamesPrompt, namingServiceName, suggestNames } from './suggestNames'

vi.mock('../aiClients', async (original) => ({ ...(await original()), callClaude: vi.fn(), callGemini: vi.fn() }))

afterEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
})

it('asks the service chosen in Scan settings, else one that is set up, else nobody', () => {
  expect(namingServiceName()).toBeNull()
  setReceiptSettings({ claudeApiKey: 'k' })
  expect(namingServiceName()).toBe('Anthropic Claude')
  setReceiptSettings({ geminiApiKey: 'k' })
  expect(namingServiceName()).toBe('Google Gemini')
  setReceiptSettings({ strategyId: 'claude' })
  expect(namingServiceName()).toBe('Anthropic Claude')
})

it('gives each printed text its own answer, and none that is made up', async () => {
  setReceiptSettings({ claudeApiKey: 'k' })
  const names = [
    { index: 2, name: 'Latte 2L' },
    { index: 0, name: 'Pomodori ciliegini' },
    { index: 9, name: 'Nothing' },
  ]
  callClaude.mockResolvedValue(JSON.stringify({ names }))
  expect(await suggestNames(['POMOD. CILIEG.', 'DET PIATTI', 'LATTE'])).toEqual(['Pomodori ciliegini', null, null])
  expect(callGemini).not.toHaveBeenCalled()
})

it("doesn't ask about nothing", async () => {
  setReceiptSettings({ claudeApiKey: 'k' })
  expect(await suggestNames([])).toEqual([])
  expect(callClaude).not.toHaveBeenCalled()
})

it('quotes the names as data', () => {
  expect(buildNamesPrompt(['A "B"', 'C'])).toContain('0. "A \\"B\\""\n1. "C"')
})
