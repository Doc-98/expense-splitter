import { listScanServices, parseReceipt } from './receipt-parsing'
import { receiptData } from './readablePhoto'
import { guessMediaType } from './receiptFile'

// Reads one receipt with one service and returns { items, total }: what was
// found, and the total printed on it (null if none was). Throws with a
// message to show when it can't, or when there was nothing to find. `onItems`
// and `signal`: see parseReceipt.
export async function readReceipt({ file, serviceId, categoryNames, onProgress, onItems, signal }) {
  const { base64, mediaType } = await receiptData(file)
  const { items, total = null } = await parseReceipt(
    base64,
    mediaType,
    (p) => onProgress(Math.round(p * 100)),
    categoryNames,
    serviceId,
    { onItems, signal }
  )
  if (!items?.length) {
    throw new Error(`${serviceName(serviceId)} couldn't find any items. Try another service, or take a sharper photo.`)
  }
  return { items, total }
}

export function serviceName(serviceId) {
  return listScanServices().find((s) => s.id === serviceId)?.name
}

// Every service, for files that will all be read by the same one: it has to
// be able to read each of them.
export function servicesForFiles(files) {
  const types = [...new Set(files.map(guessMediaType))]
  const [first, ...rest] = (types.length ? types : [undefined]).map((type) => listScanServices(type))
  return first.map((s, i) => ({ ...s, problem: s.problem || rest.find((list) => list[i].problem)?.[i].problem || null }))
}
