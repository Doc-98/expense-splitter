// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { guessMediaType, pickReceiptFiles, receiptFileProblem } from './receiptFile'

describe('receiptFile helpers', () => {
  describe('receiptFileProblem', () => {
    it.each([
      ['photo.jpg', 'image/jpeg'],
      ['photo.png', 'image/png'],
      ['photo.webp', 'image/webp'],
      ['photo.heic', 'image/heic'],
      ['receipt.pdf', 'application/pdf'],
      ['receipt.txt', 'text/plain'],
      ['receipt.html', 'text/html'],
    ])('accepts %s (%s)', (name, type) => {
      const file = new File(['data'], name, { type })
      expect(receiptFileProblem(file)).toBeNull()
    })

    it.each([
      'photo.heic',
      'receipt.pdf',
      'receipt.html',
      'receipt.txt',
      'RECEIPT.PDF',
      'IMG.HEIC',
    ])('accepts supported extension %s even when type is empty', (name) => {
      const file = new File(['data'], name, { type: '' })
      expect(receiptFileProblem(file)).toBeNull()
    })

    it.each([
      ['notes.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      ['logo.svg', 'image/svg+xml'],
      ['logo.svg', ''],
      ['archive.zip', 'application/zip'],
    ])('rejects wrong file %s (%s) with a message naming it', (name, type) => {
      const file = new File(['data'], name, { type })
      const problem = receiptFileProblem(file)
      expect(typeof problem).toBe('string')
      expect(problem.length).toBeGreaterThan(0)
      expect(problem).toContain(name)
    })

    it('rejects a folder (empty content and empty type) with a message naming it', () => {
      const folder = new File([], 'Receipts', { type: '' })
      const problem = receiptFileProblem(folder)
      expect(typeof problem).toBe('string')
      expect(problem.length).toBeGreaterThan(0)
      expect(problem).toContain('Receipts')
    })
  })

  it.each(['pdf', 'jpg', '.pdf', 'constructor'])('takes no type from a name without an extension: %s', (name) => {
    const file = new File([], name, { type: '' })
    expect(receiptFileProblem(file)).toContain(name)
    expect(guessMediaType(file)).toBe('image/jpeg')
  })

  describe('pickReceiptFiles', () => {
    const named = (...names) => names.map((name) => new File(['x'], name, { type: '' }))

    it('keeps the good files and names the others', () => {
      const [a, bad, b] = named('a.jpg', 'plan.docx', 'b.pdf')
      expect(pickReceiptFiles([a, b])).toEqual({ files: [a, b], problem: null })
      const picked = pickReceiptFiles([a, bad, b])
      expect(picked.files).toEqual([a, b])
      expect(picked.problem).toContain('“plan.docx”')
      expect(pickReceiptFiles(named('1.zip', '2.zip', '3.zip', '4.zip')).problem).toContain('“1.zip”, “2.zip” and 2 more')
    })

    it('takes what fits and says how many were left out', () => {
      const files = named('a.jpg', 'b.jpg', 'c.jpg')
      const picked = pickReceiptFiles(files, { room: 2 })
      expect(picked.files).toEqual(files.slice(0, 2))
      expect(picked.problem).toContain('1 was left out')
      expect(pickReceiptFiles(files, { room: 0 })).toEqual({ files: [], problem: expect.stringContaining('3 were left out') })
    })

    it("doesn't count files it can't read towards the limit", () => {
      const [bad, ...good] = named('plan.docx', 'a.jpg', 'b.jpg')
      expect(pickReceiptFiles([bad, ...good], { room: 2 })).toEqual({ files: good, problem: expect.stringContaining('“plan.docx”') })
    })

    it('takes any file from a phone, which may not know its type', () => {
      const files = named('1000012')
      expect(pickReceiptFiles(files, { check: false })).toEqual({ files, problem: null })
    })
  })

  describe('guessMediaType', () => {
    it('keeps explicit MIME types', () => {
      expect(guessMediaType(new File(['data'], 'receipt.jpg', { type: 'image/jpeg' }))).toBe('image/jpeg')
      expect(guessMediaType(new File(['data'], 'receipt.pdf', { type: 'application/pdf' }))).toBe('application/pdf')
    })

    it.each([
      ['photo.heic', 'image/heic'],
      ['IMG.HEIC', 'image/heic'],
      ['receipt.pdf', 'application/pdf'],
      ['RECEIPT.PDF', 'application/pdf'],
      ['receipt.html', 'text/html'],
      ['receipt.txt', 'text/plain'],
    ])('guesses %s as %s when type is empty', (name, expected) => {
      expect(guessMediaType(new File(['data'], name, { type: '' }))).toBe(expected)
    })
  })
})
