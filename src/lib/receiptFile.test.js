// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { guessMediaType, receiptFileProblem } from './receiptFile'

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
