import { fileToBase64, guessMediaType, knownType } from './receiptFile'

// iPhones save photos as HEIC. Safari shows those, but other browsers can't,
// and neither can Free OCR, Claude or Ollama, so they're turned into a JPEG
// as soon as something needs to look at them.

const MAX_SIZE = 4000 // within what every phone's canvas can hold
const BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']

// Some browsers don't know the type at all, so an unnamed one is worth a look.
export function mayBeHeic(file) {
  const type = knownType(file)
  return !type || /^image\/hei[cf]/.test(type)
}

async function isHeic(file) {
  if (!mayBeHeic(file)) return false
  const start = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()))
  return start.slice(4, 8) === 'ftyp' && BRANDS.includes(start.slice(8, 12))
}

const converted = new WeakMap()
let lastConversion = Promise.resolve()

// One at a time: several open at once can be too much for a phone.
function convertNext(file) {
  const photo = lastConversion.then(() => toJpeg(file))
  lastConversion = photo.catch(() => {})
  return photo
}

// The file itself, or a JPEG of it when it's a HEIC photo. Converted once,
// however many places ask.
export function readablePhoto(file) {
  if (!converted.has(file)) {
    const photo = isHeic(file).then((heic) => (heic ? convertNext(file) : file))
    converted.set(file, photo)
    // Not kept when it fails: without a connection the next try may work.
    photo.catch(() => converted.delete(file))
  }
  return converted.get(file)
}

// A receipt file as the scan services take it.
export async function receiptData(file) {
  const readable = await readablePhoto(file)
  return { base64: await fileToBase64(readable), mediaType: guessMediaType(readable) }
}

async function toJpeg(file) {
  const bitmap = await openHeic(file)
  const scale = Math.min(1, MAX_SIZE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
  if (!blob) throw new Error(CANT_OPEN)
  return new File([blob], file.name.replace(/\.hei[cf]$/i, '') + '.jpg', { type: 'image/jpeg' })
}

const CANT_OPEN = "Couldn't open this HEIC photo. Save it as a JPEG and add that instead."

async function openHeic(file) {
  try {
    return await createImageBitmap(file)
  } catch {
    // Not a browser that reads HEIC: on to the converter.
  }
  let heicTo
  try {
    // About 800 KB to download, so only for those who need it. It isn't kept
    // for offline use either (see globIgnores in vite.config.js).
    ;({ heicTo } = await import('heic-to'))
  } catch {
    throw new Error("Couldn't load what's needed to open a HEIC photo. Check your connection and try again.")
  }
  try {
    return await heicTo({ blob: file, type: 'bitmap' })
  } catch {
    throw new Error(CANT_OPEN)
  }
}
