import { adaptiveThreshold, preprocessPixels, toGrayscale } from './imagePreprocess'
import { findReceipt } from './findReceipt'
import { cutStrips } from './strips'
import { flatSize, grow, layFlat, printTilt, turn, wholePhoto } from './straighten'

// Photos are opened no bigger than this: enough for small print, and within
// what every phone's canvas can hold.
const MAX_OPENED = 4000
const FINDER_SIZE = 400

// For Free OCR. The width is what makes print legible, so a long receipt gets
// more pixels than a square one.
const OCR_WIDTH = 1400
const OCR_HEIGHT = 5000

// What the AI services look at: past this, Claude shrinks the picture itself,
// and it refuses one over 10 MB.
const AI_SIZE = 2576
// They cope with some table around the receipt, so the cut leaves some.
const AI_MARGIN = 0.03

function openPhoto(imageBase64, mediaType) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not load the image for preprocessing'))
    img.src = `data:${mediaType};base64,${imageBase64}`
  })
}

function pixelsOf(img, maxSize) {
  const scale = Math.min(1, maxSize / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.width * scale)
  canvas.height = Math.round(img.height * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingQuality = 'high'
  // Under a see-through picture, which would come out black otherwise.
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

function encode(rgba, width, height, type, quality) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  const imageData = ctx.createImageData(width, height)
  imageData.data.set(rgba)
  ctx.putImageData(imageData, 0, 0)
  const base64 = canvas.toDataURL(type, quality).split(',')[1]
  // What a phone out of memory gives.
  if (!base64) throw new Error('Could not prepare the photo')
  return { base64, mediaType: type }
}

// The receipt's corners in the photo opened as `photo`, or null.
function cornersIn(img, photo) {
  const small = pixelsOf(img, FINDER_SIZE)
  const scale = photo.width / small.width
  return findReceipt(small.data, small.width, small.height)?.map((c) => ({ x: c.x * scale, y: c.y * scale })) ?? null
}

function fit({ width, height }, maxWidth, maxHeight) {
  const scale = Math.min(1, maxWidth / width, maxHeight / height)
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))]
}

function levelPrint(photo, corners) {
  const [width, height] = fit(flatSize(corners), 600, 1200)
  const gray = toGrayscale(layFlat(photo, corners, width, height))
  return turn(corners, printTilt(adaptiveThreshold(gray, width, height), width, height))
}

// For Free OCR: the receipt cut out, straight, in black and white, as `strips`
// to read from top to bottom. `cut` says whether the receipt was found; `whole: true` leaves everything in.
export async function preprocessImageForOcr(imageBase64, mediaType, { whole = false } = {}) {
  const img = await openPhoto(imageBase64, mediaType)
  const photo = pixelsOf(img, MAX_OPENED)
  const found = whole ? null : cornersIn(img, photo)
  const corners = levelPrint(photo, found ?? wholePhoto(photo.width, photo.height))
  const [width, height] = fit(flatSize(corners), found ? OCR_WIDTH : 2000, found ? OCR_HEIGHT : 2000)
  // Levelling the print can bring some table back in, so that's left out.
  const pixels = preprocessPixels(layFlat(photo, corners, width, height, found), width, height)
  // PNG (lossless): no compression marks on a picture just cleaned up.
  const strips = cutStrips(pixels, width, height).map((s) => encode(s.pixels, width, s.height, 'image/png'))
  return { strips, cut: Boolean(found) }
}

// For the AI services: the receipt with a little around it, in colour, no
// bigger than they use.
export async function preparePhotoForAi(imageBase64, mediaType) {
  const img = await openPhoto(imageBase64, mediaType)
  const photo = pixelsOf(img, MAX_OPENED)
  const found = cornersIn(img, photo)
  const corners = found ? grow(found, AI_MARGIN) : wholePhoto(photo.width, photo.height)
  const [width, height] = fit(flatSize(corners), AI_SIZE, AI_SIZE)
  return encode(layFlat(photo, corners, width, height), width, height, 'image/jpeg', 0.9)
}
