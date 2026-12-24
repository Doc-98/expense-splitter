// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  printedKey,
  renameRows,
  renamesFor,
  sameWords,
  shopKey,
  tidyCapitals,
  usableSuggestion,
  withGroupNames,
  withReadableNames,
} from './itemNames'

describe('tidyCapitals (brief 13)', () => {
  it('converts ALL CAPS to sentence case while preserving units like 1L', () => {
    expect(tidyCapitals('LATTE INTERO 1L')).toBe('Latte intero 1L')
  })

  it('leaves text with any lowercase letter untouched', () => {
    expect(tidyCapitals('Coca-Cola Zero')).toBe('Coca-Cola Zero')
    expect(tidyCapitals('iPhone case')).toBe('iPhone case')
  })

  it('handles empty text safely', () => {
    expect(tidyCapitals('')).toBe('')
  })
})

describe('sameWords (brief 14)', () => {
  it('ignores capitals, accents and punctuation', () => {
    expect(sameWords('Caffè Latte!', 'CAFFE LATTE')).toBe(true)
    expect(sameWords('Pomod. Cilieg.', 'Pomodori ciliegini')).toBe(false)
  })
})

describe('printedKey (brief 15)', () => {
  it('matches through capitals, accents and punctuation', () => {
    expect(printedKey('Caffè-Latte!')).toBe(printedKey('CAFFE LATTE'))
  })

  it('matches only OCR mix-ups 0/O, 1/I/L, 5/S, 8/B', () => {
    expect(printedKey('O0')).toBe(printedKey('OO'))
    expect(printedKey('LATTE 1L')).toBe(printedKey('IATTE II'))
    expect(printedKey('S5')).toBe(printedKey('SS'))
    expect(printedKey('B8')).toBe(printedKey('BB'))
  })

  it('does not collapse unrelated letters like A vs O', () => {
    expect(printedKey('FR ROSSA')).not.toBe(printedKey('FR ROSSO'))
  })
})

describe('shopKey (brief 16)', () => {
  it('strips numbers from the bill title', () => {
    expect(shopKey('Lidl 12/12')).toBe(shopKey('Lidl'))
    expect(shopKey('Lidl 04/01/2026')).toBe(shopKey('Lidl'))
    expect(shopKey('Lidl')).not.toBe(shopKey('Conad'))
  })

  it('treats missing or blank title as empty shop', () => {
    expect(shopKey('')).toBe(shopKey(null))
  })
})

describe('usableSuggestion (brief 14)', () => {
  it('drops suggestions that introduce a number not on the receipt', () => {
    expect(usableSuggestion('Latte 2L', 'LATTE')).toBeNull()
    expect(usableSuggestion('Uova 12', 'UOVA FRESCHE')).toBeNull()
  })

  it('keeps suggestions whose numbers appear on the receipt', () => {
    expect(usableSuggestion('Latte intero 1L', 'LAT. INT. 1L')).toBe('Latte intero 1L')
  })

  it('drops suggestions that only change capitals, accents or punctuation', () => {
    expect(usableSuggestion('Caffè Latte', 'CAFFE-LATTE!')).toBeNull()
    expect(usableSuggestion('Latte', 'LATTE')).toBeNull()
  })

  it('drops blank or missing suggestions', () => {
    expect(usableSuggestion('', 'LATTE')).toBeNull()
    expect(usableSuggestion(null, 'LATTE')).toBeNull()
  })
})

describe('renamesFor (brief 16)', () => {
  const keyMilk = printedKey('LATTE')
  const lidl = shopKey('Lidl')
  const conad = shopKey('Conad')

  it('prefers the same shop over a later rename from another shop', () => {
    // Rows are latest first
    const rows = [
      { printed_key: keyMilk, shop: conad, name: 'Latte Conad' },
      { printed_key: keyMilk, shop: lidl, name: 'Latte Lidl' },
    ]
    const map = renamesFor(rows, 'Lidl 12/12')
    expect(map.get(keyMilk)).toBe('Latte Lidl')
  })

  it('falls back to the latest rename from any shop when there is none for the same shop', () => {
    const rows = [
      { printed_key: keyMilk, shop: conad, name: 'Latte fresco' },
      { printed_key: keyMilk, shop: shopKey('Coop'), name: 'Latte vecchio' },
    ]
    const map = renamesFor(rows, 'Esselunga')
    expect(map.get(keyMilk)).toBe('Latte fresco')
  })

  it('picks the latest same-shop rename when there are multiple', () => {
    const rows = [
      { printed_key: keyMilk, shop: lidl, name: 'New Lidl Milk' },
      { printed_key: keyMilk, shop: lidl, name: 'Old Lidl Milk' },
    ]
    expect(renamesFor(rows, 'Lidl').get(keyMilk)).toBe('New Lidl Milk')
  })
})

describe('withReadableNames (brief 13, edge cases)', () => {
  it('picks group earlier name first, marked not suggested', () => {
    const renames = new Map([[printedKey('LAT. INT.'), 'Latte del gruppo']])
    const [item] = withReadableNames([{ name: 'Latte intero', printed: 'LAT. INT.' }], renames)
    expect(item).toMatchObject({ name: 'Latte del gruppo', printed: 'LAT. INT.', suggested: false })
  })

  it('picks AI suggestion next, marked suggested', () => {
    const [item] = withReadableNames([{ name: 'Pomodori ciliegini', printed: 'POMOD. CILIEG.' }], new Map())
    expect(item).toMatchObject({ name: 'Pomodori ciliegini', printed: 'POMOD. CILIEG.', suggested: true })
  })

  it('falls back to tidyCapitals when AI suggestion is missing, sameWords, or adds a number', () => {
    const items = withReadableNames(
      [
        { name: 'Latte 2L', printed: 'LATTE' },
        { name: 'Caffè latte', printed: 'CAFFE-LATTE!' },
        { name: '', printed: 'PANE FRESCO' },
      ],
      new Map()
    )
    expect(items[0]).toMatchObject({ name: 'Latte', printed: 'LATTE', suggested: false })
    expect(items[1]).toMatchObject({ name: 'Caffe-latte!', printed: 'CAFFE-LATTE!', suggested: false })
    expect(items[2]).toMatchObject({ name: 'Pane fresco', printed: 'PANE FRESCO', suggested: false })
  })

  it('keeps the service name with no printed text when a row has no printed text', () => {
    const [item] = withReadableNames([{ name: 'Unknown item', printed: null }], new Map())
    expect(item.name).toBe('Unknown item')
    expect(item.printed).toBeFalsy()
    expect(item.suggested).toBe(false)
  })
})

describe('withGroupNames (brief 18)', () => {
  it('applies group renames to undecided items and leaves decided items alone', () => {
    const items = [
      { name: 'Latte intero', printed_name: 'LAT. INT.', name_suggested: true, named: false },
      { name: 'My own milk', printed_name: 'LAT. INT.', name_suggested: false, named: true },
    ]
    const renames = new Map([[printedKey('LAT. INT.'), 'Latte Lidl']])
    const updated = withGroupNames(items, renames)
    expect(updated[0]).toMatchObject({ name: 'Latte Lidl', name_suggested: false })
    expect(updated[1]).toMatchObject({ name: 'My own milk', name_suggested: false, named: true })
  })

  it('takes the group names off again when given an empty Map', () => {
    const items = [{ name: 'Latte Lidl', printed_name: 'LAT. INT.', name_suggested: false, named: false }]
    const updated = withGroupNames(items, new Map())
    expect(updated[0].name).toBe('Lat. int.')
    expect(updated[0].name_suggested).toBe(false)
  })
})

describe('renameRows (brief 17)', () => {
  it('skips departments, discounts, text without letters, and items without printed_name', () => {
    const rows = renameRows('g1', 'Lidl 12/12', [
      { printed_name: 'POMOD. CILIEG.', name: 'Pomodori ciliegini' },
      { printed_name: 'REPARTO 1', name: 'Apples' },
      { printed_name: 'GASTRONOMIA', name: 'Ham' },
      { printed_name: 'SCONTO', name: 'Discount' },
      { printed_name: '123456', name: 'Cookies' },
      { printed_name: '---', name: 'Bag' },
      { printed_name: null, name: 'Typed item' },
    ])
    expect(rows).toEqual([
      {
        group_id: 'g1',
        printed_key: printedKey('POMOD. CILIEG.'),
        shop: shopKey('Lidl 12/12'),
        name: 'Pomodori ciliegini',
      },
    ])
  })

  it('uses empty shop string when bill has no title', () => {
    const rows = renameRows('g1', '', [{ printed_name: 'LAT. INT.', name: 'Latte intero' }])
    expect(rows).toEqual([
      { group_id: 'g1', printed_key: printedKey('LAT. INT.'), shop: '', name: 'Latte intero' },
    ])
  })
})
