import { geminiStrategy } from './strategies/geminiStrategy'
import { claudeStrategy } from './strategies/claudeStrategy'
import { ollamaStrategy } from './strategies/ollamaStrategy'
import { spatialStrategy } from './strategies/spatialStrategy'
import { getReceiptSettings } from '../receiptSettings'
import { mediaKindFor } from './mediaKind'
import { categoryExamples, withPastCategories } from '../pastItemCategories'
import { preparePhotoForAi } from './preprocessImage'

// Ordered roughly by "requires the most setup" first. spatialStrategy is
// always last and always configured — it's the guaranteed fallback, so a
// scan never just fails outright even if nothing else is set up.
export const STRATEGIES = [geminiStrategy, claudeStrategy, ollamaStrategy, spatialStrategy]

const DESCRIPTIONS = {
  gemini: 'Cloud, with your own key',
  claude: 'Cloud, with your own key',
  ollama: 'On your own computer',
  spatial: 'On this device, no account',
}

function resolveStrategy() {
  const { strategyId } = getReceiptSettings()
  return STRATEGIES.find((s) => s.id === strategyId && s.isConfigured()) || spatialStrategy
}

// `categoryNames` is optional — a group with no categories yet (or a
// caller with no group context, like the sample-receipt demo) just gets
// plain item extraction, same as before this existed.
// `strategyId` picks a service for this one scan (the new bill page asks
// each time); without it, the one chosen in Scan settings reads it.
//
// Resolves to { items, total }: each item is { name, quantity, unit_price,
// total_price, category }, and `total` is the one printed on the receipt, null
// when it wasn't found.
//
// `live.onItems` gets the items found so far, all of them, each time there are
// more; the last word is the result's. `live.signal` stops the scan.
// `live.past`: what the group filed its items under before, or a promise of it
// (fetchPastCategories). The AI services see some of it as examples, and an
// item had before gets the same category again, whoever read the receipt.
export async function parseReceipt(imageBase64, mediaType, onProgress, categoryNames = [], strategyId = null, live = {}) {
  const strategy = STRATEGIES.find((s) => s.id === strategyId && s.isConfigured()) || resolveStrategy()
  let photo = { base64: imageBase64, mediaType }
  // Free OCR prepares its own. If this can't, the service gets it as it came.
  if (strategy !== spatialStrategy && mediaKindFor(mediaType) === 'image') {
    photo = await preparePhotoForAi(imageBase64, mediaType).catch(() => photo)
  }
  live.signal?.throwIfAborted()
  const { items, total } = await strategy.parse(photo.base64, photo.mediaType, onProgress, categoryNames, {
    onItems: live.onItems,
    signal: live.signal,
    // Free OCR has no use for them, so it needn't wait.
    examples: strategy === spatialStrategy ? [] : categoryExamples(await live.past),
  })
  return { items: withPastCategories(items, await live.past), total, strategyLabel: strategy.label }
}

// Just the bits ScanReceiptButton.jsx's compact scan-method chip needs —
// not the whole strategy object, which also carries `parse`/`isConfigured`
// the caller has no use for.
export function currentStrategySummary() {
  const { shortLabel, badge } = resolveStrategy()
  return { shortLabel, badge }
}

// Every service, for the new bill page's "Read it with" list. `ready` is
// whether it's set up on this device; `problem` says why it can't read
// this kind of file, matching what each strategy's own parse() refuses.
export function listScanServices(mediaType = 'image/jpeg') {
  const kind = mediaKindFor(mediaType)
  return STRATEGIES.map((s) => {
    const problem =
      s.id === 'ollama' && kind !== 'image'
        ? 'Reads photos only'
        : s.id === 'spatial' && kind === 'text'
          ? 'Reads photos and PDFs only'
          : null
    return { id: s.id, name: s.shortLabel, description: DESCRIPTIONS[s.id], badge: s.badge, ready: s.isConfigured(), problem }
  })
}

// The service to preselect: the one used for the last scan on this device,
// else the one chosen in Scan settings, else any that can read this file.
export function preferredScanServiceId(services) {
  const { lastScanStrategyId, strategyId } = getReceiptSettings()
  const usable = services.filter((s) => s.ready && !s.problem)
  const pick = [lastScanStrategyId, strategyId, 'spatial'].find((id) => usable.some((s) => s.id === id))
  return pick || usable[0]?.id || null
}
