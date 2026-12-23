// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { MAX_RECEIPTS, pickReceiptFiles } from './receiptFile'

const file = (name, type) => new File(['data'], name, { type })

describe('receiptFile: pickReceiptFiles & MAX_RECEIPTS (black-box)', () => {
  it('sets MAX_RECEIPTS to 10', () => {
    expect(MAX_RECEIPTS).toBe(10)
  })

  it('returns an empty list and no problem when given no files', () => {
    expect(pickReceiptFiles([], { room: 10, check: true })).toEqual({ files: [], problem: null })
  })

  it('accepts multiple valid files up to MAX_RECEIPTS with no problem', () => {
    const input = Array.from({ length: 10 }, (_, i) => file(`r${i + 1}.jpg`, 'image/jpeg'))
    const result = pickReceiptFiles(input, { room: MAX_RECEIPTS, check: true })
    expect(result.files).toEqual(input)
    expect(result.problem).toBeNull()
  })

  it('keeps only the first 10 files when more than MAX_RECEIPTS are given', () => {
    const input = Array.from({ length: 12 }, (_, i) => file(`r${i + 1}.jpg`, 'image/jpeg'))
    const result = pickReceiptFiles(input, { room: MAX_RECEIPTS, check: true })
    expect(result.files).toHaveLength(10)
    expect(result.files.map((f) => f.name)).toEqual(input.slice(0, 10).map((f) => f.name))
    expect(typeof result.problem).toBe('string')
    expect(result.problem.length).toBeGreaterThan(0)
  })

  it('respects a smaller room value and reports extra files left out', () => {
    const input = [1, 2, 3, 4, 5].map((n) => file(`r${n}.png`, 'image/png'))
    const result = pickReceiptFiles(input, { room: 3, check: true })
    expect(result.files.map((f) => f.name)).toEqual(['r1.png', 'r2.png', 'r3.png'])
    expect(typeof result.problem).toBe('string')
    expect(result.problem.length).toBeGreaterThan(0)
  })

  it('returns no files and a problem when room is 0', () => {
    const result = pickReceiptFiles([file('r1.jpg', 'image/jpeg')], { room: 0, check: true })
    expect(result.files).toEqual([])
    expect(typeof result.problem).toBe('string')
    expect(result.problem.length).toBeGreaterThan(0)
  })

  it('filters out unreadable files when check is true, naming them and keeping good ones', () => {
    const good1 = file('good1.jpg', 'image/jpeg')
    const badDoc = file('notes.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    const badSvg = file('logo.svg', 'image/svg+xml')
    const badNoExt = new File([], 'Receipts', { type: '' })
    const badPdfWord = new File([], 'pdf', { type: '' })
    const good2 = file('good2.pdf', 'application/pdf')

    const result = pickReceiptFiles([good1, badDoc, badSvg, badNoExt, badPdfWord, good2], { room: 10, check: true })
    expect(result.files).toEqual([good1, good2])
    expect(result.problem).toContain('notes.docx')
    expect(result.problem).toContain('logo.svg')
    expect(result.problem).toContain('Receipts')
    expect(result.problem).toContain('pdf')
  })

  it('returns empty files and names rejected files when all files are unreadable', () => {
    const bad1 = file('logo.svg', 'image/svg+xml')
    const bad2 = file('archive.zip', 'application/zip')
    const result = pickReceiptFiles([bad1, bad2], { room: 10, check: true })
    expect(result.files).toEqual([])
    expect(result.problem).toContain('logo.svg')
    expect(result.problem).toContain('archive.zip')
  })

  it('drops bad files before applying room limit when check is true', () => {
    const bad = file('bad.svg', 'image/svg+xml')
    const good = [1, 2, 3].map((n) => file(`good${n}.jpg`, 'image/jpeg'))
    const result = pickReceiptFiles([bad, ...good], { room: 2, check: true })
    expect(result.files).toEqual(good.slice(0, 2))
    expect(result.problem).toContain('bad.svg')
  })

  it('skips type checking when check is false (phone) but still enforces room', () => {
    const unknown1 = new File(['x'], 'photo1', { type: '' })
    const unknown2 = new File(['x'], 'photo2', { type: '' })
    const unknown3 = new File(['x'], 'photo3', { type: '' })

    const within = pickReceiptFiles([unknown1, unknown2], { room: 2, check: false })
    expect(within).toEqual({ files: [unknown1, unknown2], problem: null })

    const over = pickReceiptFiles([unknown1, unknown2, unknown3], { room: 2, check: false })
    expect(over.files).toEqual([unknown1, unknown2])
    expect(typeof over.problem).toBe('string')
    expect(over.problem.length).toBeGreaterThan(0)
  })
})
