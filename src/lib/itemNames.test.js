import { describe, expect, it } from 'vitest'
import {
  couldBeClearer,
  printedDiffers,
  printedKey,
  printedNameBack,
  renameRows,
  renamesFor,
  tidyCapitals,
  usableSuggestion,
  withGroupNames,
  withReadableNames,
} from './itemNames'

describe('printedKey', () => {
  it('sees through capitals, accents, punctuation and what OCR mixes up, and no more', () => {
    expect(printedKey('FR. R0SSA')).toBe(printedKey('Fr rossa'))
    expect(printedKey("CAFFE' 1L")).toBe(printedKey('Caffè IL'))
    expect(printedKey('B8 S5 O0')).toBe(printedKey('88 55 00'))
    expect(printedKey('FR ROSSA')).not.toBe(printedKey('FR ROSSO'))
    expect(printedKey('LATTE 1L')).not.toBe(printedKey('LATTE 2L'))
  })
})

describe('tidyCapitals', () => {
  it.each([
    ['LATTE INTERO 1L', 'Latte intero 1L'],
    ['PASTA 500G', 'Pasta 500g'],
    ['È BIO', 'È bio'],
    ['PROSC. PARMA DOP', 'Prosc. parma DOP'],
    ['1KG PATATE', '1kg patate'],
    ['Coca-Cola ZERO', 'Coca-Cola ZERO'],
    ['*UOVA', '*Uova'],
  ])('%s becomes %s', (printed, name) => expect(tidyCapitals(printed)).toBe(name))
})

describe('usableSuggestion', () => {
  it('takes a completed name, but no number the receipt has not', () => {
    expect(usableSuggestion('Pomodori ciliegini', 'POMOD. CILIEG.')).toBe('Pomodori ciliegini')
    expect(usableSuggestion('Latte intero 1L', 'LATTE INT 1L')).toBe('Latte intero 1L')
    expect(usableSuggestion('Latte intero 1L', 'LATTE INT')).toBeNull()
    expect(usableSuggestion('Latte 1% 1L', 'LATTE 1L')).toBeNull()
    expect(usableSuggestion('Bicchieri 2 da 2L', 'BICCH. 2X2L')).toBe('Bicchieri 2 da 2L')
    expect(usableSuggestion('latte int', 'LATTE INT.')).toBeNull()
    expect(usableSuggestion(undefined, 'LATTE')).toBeNull()
  })
})

describe('renamesFor', () => {
  it('goes by the same shop first, then the latest', () => {
    const rows = [
      { printed_key: 'fr', shop: 'coop', name: 'Frutta' },
      { printed_key: 'fr', shop: 'lidl', name: 'Frutti rossi' },
    ]
    expect(renamesFor(rows, 'LIDL 12/12').get('fr')).toBe('Frutti rossi')
    expect(renamesFor(rows, '').get('fr')).toBe('Frutta')
  })
})

describe('withReadableNames', () => {
  const read = (item, renames) => withReadableNames([item], renames)[0]

  it("puts the group's own name before an AI's, and that before the printed text", () => {
    const item = { name: 'Fragole rosse', printed: 'FR ROSSA' }
    expect(read(item, new Map([['fr rossa', 'Frutti rossi']]))).toEqual({
      name: 'Frutti rossi',
      printed: 'FR ROSSA',
      suggested: false,
      asRead: { name: 'Fragole rosse', suggested: true },
    })
    expect(read(item)).toEqual({ name: 'Fragole rosse', printed: 'FR ROSSA', suggested: true })
    expect(read({ name: 'FR ROSSA' })).toEqual({ name: 'Fr rossa', printed: 'FR ROSSA', suggested: false })
  })

  it('falls back to the printed text when a suggestion made something up', () => {
    expect(read({ name: 'Latte 2L', printed: 'LATTE' })).toEqual({ name: 'Latte', printed: 'LATTE', suggested: false })
  })

  it("takes the accents of an AI's name for the same words, as no suggestion", () => {
    expect(read({ name: 'Caffè latte', printed: 'CAFFE-LATTE' })).toEqual({ name: 'Caffè latte', printed: 'CAFFE-LATTE', suggested: false })
    expect(read({ name: '', printed: 'PANE FRESCO' })).toEqual({ name: 'Pane fresco', printed: 'PANE FRESCO', suggested: false })
  })

  it.each(['', null])('leaves a row without text (%j) as it is named', (printed) => {
    expect(read({ name: 'Discount', printed })).toEqual({ name: 'Discount', printed: null, suggested: false })
  })
})

it('goes by the names of another group or shop, and back, but not over a name somebody chose', () => {
  const read = { name: 'Fragole rosse', printed_name: 'FR ROSSA', name_suggested: true }
  const own = new Map([['fr rossa', 'Frutti rossi']])
  const [renamed] = withGroupNames([read], own)
  expect(renamed).toMatchObject({ name: 'Frutti rossi', name_suggested: false })
  expect(withGroupNames([renamed], new Map([['fr rossa', 'Fragole']]))[0].name).toBe('Fragole')
  expect(withGroupNames([renamed], new Map())).toEqual([read])
  const kept = [{ ...read, named: true }, { name: 'Typed in' }]
  expect(withGroupNames(kept, own)).toEqual(kept)
})

describe('an item on a bill', () => {
  const item = { name: 'Frutti rossi', printed_name: 'FR ROSSA', name_suggested: true }

  it('can get its printed name back', () => {
    expect(printedNameBack(item)).toEqual({ name: 'Fr rossa', name_suggested: false })
    expect(printedDiffers(item)).toBe(true)
    expect(printedDiffers({ ...item, ...printedNameBack(item) })).toBe(false)
    expect(printedDiffers({ name: 'Typed in' })).toBe(false)
  })

  it('is only worth asking about while its name is just the printed one', () => {
    expect(couldBeClearer({ name: 'Fr rossa', printed_name: 'FR ROSSA' })).toBe(true)
    expect(couldBeClearer(item)).toBe(false)
    expect(couldBeClearer({ ...item, name_suggested: false })).toBe(false)
    expect(couldBeClearer({ name: 'Sconto', printed_name: 'SCONTO' })).toBe(false)
    expect(couldBeClearer({ name: 'Typed in' })).toBe(false)
  })

  it('is remembered by its printed text, once, unless that means a whole department', () => {
    const rows = renameRows('g1', 'Lidl', [
      item,
      { ...item, name: 'Frutti di bosco' },
      { name: 'Prosciutto', printed_name: 'GASTRONOMIA' },
      { name: 'Pane', printed_name: 'REPARTO 1' },
      { name: 'Biscotti', printed_name: '123456' },
      { name: 'Busta', printed_name: '---' },
      { name: 'Typed in', printed_name: null },
    ])
    expect(rows).toEqual([{ group_id: 'g1', printed_key: 'fr rossa', shop: 'lidl', name: 'Frutti di bosco' }])
    expect(renameRows('g1', '', [item])[0].shop).toBe('')
  })
})
