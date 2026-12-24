// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readReceiptLines } from './lineParser'

// Builds one "line" the way Tesseract/pdfText.js hand them over — an array
// of {text, x} words, x increasing left to right. Order here is already
// left-to-right, same as real input almost always is, but readReceiptLines
// re-sorts by x itself regardless.
function line(...words) {
  return words.map((text, i) => ({ text, x: i * 10 }))
}

const extractItems = (lines) => readReceiptLines(lines).items

// Items as [name, quantity, total].
const read = (...lines) => readReceiptLines(lines).items.map((it) => [it.name, it.quantity, it.total_price])

describe('readReceiptLines', () => {
  it('splits a plain "name price" line', () => {
    const items = extractItems([line('Bananas', '2,50')])
    expect(items).toEqual([{ name: 'Bananas', unit_price: 2.5, quantity: 1, total_price: 2.5 }])
  })

  it('pulls a leading "2x" quantity prefix out of the name', () => {
    const items = extractItems([line('3x', 'Apples', '4,50')])
    expect(items).toEqual([{ name: 'Apples', unit_price: 1.5, quantity: 3, total_price: 4.5 }])
  })

  it('picks the rightmost price-shaped word, not the first one', () => {
    // A name that happens to contain something price-shaped (a product
    // code, say) shouldn't be mistaken for the actual price.
    const items = extractItems([line('Item', '12,00', 'ml', '3,99')])
    expect(items).toEqual([{ name: 'Item 12,00 ml', unit_price: 3.99, quantity: 1, total_price: 3.99 }])
  })

  it('skips a line with nothing price-shaped on it', () => {
    expect(extractItems([line('Thank you for shopping')])).toEqual([])
  })

  it('drops a negative-price line rather than treating 0 as valid', () => {
    expect(extractItems([line('Discount', '0,00')])).toEqual([])
    expect(extractItems([line('Discount', '-0,50')])).toEqual([
      { name: 'Discount', unit_price: -0.5, quantity: 1, total_price: -0.5 },
    ])
  })

  it('filters out a noise line (tax, change, card, etc.)', () => {
    const items = extractItems([line('TAX', '1,20'), line('Bananas', '2,50'), line('CASH', '10,00')])
    expect(items).toEqual([{ name: 'Bananas', unit_price: 2.5, quantity: 1, total_price: 2.5 }])
  })

  // Both of these came directly out of testing against a real Italian
  // supermarket receipt PDF: every item line there carries a one-letter
  // VAT-rate code (A/B/E) in its own column just before the price, and the
  // printout continues for several more lines *after* the real total
  // (payment method, card details, a second merchant-copy receipt) — all
  // of which have their own numbers that look exactly like a price.
  it('strips a trailing single-letter VAT code from the item name', () => {
    const items = extractItems([line('UVA', 'PIZZUTELLA', 'AL', 'KG', 'A', '3,85')])
    expect(items).toEqual([{ name: 'UVA PIZZUTELLA AL KG', unit_price: 3.85, quantity: 1, total_price: 3.85 }])
  })

  it('does not strip a one-letter word that is the entire name', () => {
    // nameWords.length > 1 guards this — a genuinely one-word, one-letter
    // name has nothing left to fall back to, so it's kept rather than
    // discarded into an empty name.
    const items = extractItems([line('X', '1,50')])
    expect(items).toEqual([{ name: 'X', unit_price: 1.5, quantity: 1, total_price: 1.5 }])
  })

  it('stops reading items entirely at the total line, not just skipping it', () => {
    const items = extractItems([
      line('Bananas', 'A', '2,50'),
      line('Apples', 'B', '4,50'),
      line('TOTALE COMPLESSIVO', '7,00'),
      line('MASTERCARD', '7,00'),
      line('RICEVUTA', 'DI', 'PAGAMENTO', '7,00'),
    ])
    expect(items).toEqual([
      { name: 'Bananas', unit_price: 2.5, quantity: 1, total_price: 2.5 },
      { name: 'Apples', unit_price: 4.5, quantity: 1, total_price: 4.5 },
    ])
  })

  it('reproduces the real receipt end to end: 3 items, VAT codes stripped, footer ignored', () => {
    const lines = [
      line('DESCRIZIONE', 'IVA', 'EURO'),
      line('UVA PIZZUTELLA AL KG', 'A', '3,85'),
      line('SACCHETTO MATER-B', 'E', '0,02'),
      line('ASPARAGI VERDI 500G', 'A', '6,99'),
      line('TOTALE ARTICOLI: 3'),
      line('TOTALE COMPLESSIVO EURO', '10,86'),
      line('di cui IVA', '0,75'),
      line('Pagamento elettronico', '10,86'),
      line('MASTERCARD', '10,86'),
    ]
    const items = extractItems(lines)
    expect(items).toEqual([
      { name: 'UVA PIZZUTELLA AL KG', unit_price: 3.85, quantity: 1, total_price: 3.85 },
      { name: 'SACCHETTO MATER-B', unit_price: 0.02, quantity: 1, total_price: 0.02 },
      { name: 'ASPARAGI VERDI 500G', unit_price: 6.99, quantity: 1, total_price: 6.99 },
    ])
    const sum = items.reduce((s, it) => s + it.unit_price * it.quantity, 0)
    expect(Math.round(sum * 100) / 100).toBe(10.86)
  })

  it('takes a price alone on its row off the item above', () => {
    expect(read(line('LATTE', '3,00'), line('-0,50'), line('PANE', '2,00'))).toEqual([
      ['LATTE', 1, 2.5],
      ['PANE', 1, 2],
    ])
    expect(read(line('LATTE', '3,00'), line('−', '0,50'))).toEqual([['LATTE', 1, 2.5]])
    expect(read(line('2x', 'LATTE', '3,00'), line('0,50-'))).toEqual([['LATTE', 2, 2.5]])
  })

  it('lists such a discount by itself when it cannot be the item above', () => {
    expect(read(line('LATTE', '3,00'), line('-5,00'))).toEqual([['LATTE', 1, 3], ['Discount', 1, -5]])
    expect(read(line('-5,00'))).toEqual([['Discount', 1, -5]])
  })

  it('keeps a discount that has a name on its own line, however its minus is printed', () => {
    for (const price of [['-0,50'], ['0,50-'], ['−0,50'], ['-', '0,50'], ['0,50', '-'], ['-€0,50'], ['€-0,50']]) {
      expect(read(line('LATTE', '3,00'), line('SCONTO', 'FIDATY', ...price))).toEqual([
        ['LATTE', 1, 3],
        ['SCONTO FIDATY', 1, -0.5],
      ])
    }
  })

  it('takes a loose dash beside an ordinary name as a dash or a speck', () => {
    expect(read(line('Pizza', '-', '8,50'))).toEqual([['Pizza', 1, 8.5]])
    expect(read(line('BANANE', 'BIO', '7,62', '-'))).toEqual([['BANANE BIO', 1, 7.62]])
  })

  it('keeps discounts between the subtotal and the total, but not taxes', () => {
    const lines = [
      line('LATTE', '3,00'),
      line('SUBTOTALE', '3,00'),
      line('SCONTO', 'CARTA', '-0,50'),
      line('-0,20'),
      line('Sales tax', '1,00'),
      line('COPERTO', '2,00'),
      line('TOTALE', '4,30'),
      line('CONTANTI', '-5,00'),
    ]
    expect(read(...lines)).toEqual([['LATTE', 1, 3], ['SCONTO CARTA', 1, -0.5], ['Discount', 1, -0.2], ['COPERTO', 1, 2]])
    expect(readReceiptLines(lines).total).toBe(4.3)
  })

  it('keeps items whose names only contain a receipt word', () => {
    const names = ['Olive verdi', 'Oliva', 'Cashews', 'Carta igienica', 'Carta forno', 'Cardamom', 'Taxi', 'Cassata', 'Saliva', 'City tax', 'New Balance socks', 'COLGATE TOTAL', 'Total 5% yoghurt', 'Total 0 % yogurt', 'Total Clean', 'Gift card', 'Balance bike', 'Maestro olive', 'Cambio pile', 'Visa gift card', 'Change bag']
    expect(read(...names.map((n) => line(n, '1,00'))).map(([n]) => n)).toEqual(names)
  })

  it.each([
    'SUMME', 'Gesamtbetrag EUR', 'TOTAL TTC', 'NET À PAYER', 'MONTANT DÛ', 'IMPORTE', 'TOTAL A PAGAR', 'T0TALE', 'Grand Total', 'Amount due', 'TOTALE COMPLESSIVO', 'Total 3 items',
  ])('stops at the total in other words: %s', (word) => {
    const lines = [line('Pane', '2,00'), line(word, '2,00'), line('Something', '9,00')]
    expect(readReceiptLines(lines)).toMatchObject({ items: [{ name: 'Pane' }], total: 2 })
  })

  it.each([
    'BAR', 'Rückgeld', 'CB', 'EFECTIVO', 'BANCOMAT', 'Carta di credito', 'CARD ****1234', 'IVA 22%', 'di cui IVA', 'incl. MwSt', 'Sales tax', 'TOTALE SCONTI', 'Total savings', 'YOU SAVED', 'VISA ****1234', 'Change due', 'Cash tendered',
  ])('leaves out payments, taxes and recaps: %s', (word) => {
    expect(read(line(word, '2,00'), line('Pane', '2,00'))).toEqual([['Pane', 1, 2]])
  })

  it('sees past the stray marks a photo leaves before a line', () => {
    const lines = [
      line('=', 'LATTE', '3,00'),
      line('~#', 'PANE', '2,00'),
      line('Zl', 'SUBTOTALE', '5,00'),
      line('~', '3', 'TOTALE', 'COMPLESSIVO', '5,00'),
      line('3', 'PAGAMENTO', 'CARTA', '5,00'),
    ]
    expect(read(...lines)).toEqual([['LATTE', 1, 3], ['PANE', 1, 2]])
    expect(readReceiptLines(lines).total).toBe(5)
    expect(read(line('3', 'CONTANTI', '5,00'), line('“8', 'BANCOMAT', '5,00'), line('GER', 'PAGAMENTO', 'CARTA', '5,00'))).toEqual([])
    expect(readReceiptLines([line('Lui', 'i', 'TOTALE', 'COMPLESSIVO', '147,', '94', '_')])).toEqual({ items: [], total: 147.94 })
  })

  it('reads the total from the next line, and has none when it is not printed', () => {
    expect(readReceiptLines([line('Pane', '2,00'), line('TOTALE'), line('2,00')])).toMatchObject({ items: [{}], total: 2 })
    expect(readReceiptLines([line('Pane', '2,00')]).total).toBeNull()
    expect(readReceiptLines([line('Pane', '2,00'), line('CASH', '10,00'), line('CHANGE', '8,00')]).total).toBeNull()
  })

  it('reads a quantity on its own row, below or above its item', () => {
    const latte = [['LATTE', 2, 3]]
    expect(read(line('LATTE', '3,00'), line('2', 'x', '1,50'))).toEqual(latte)
    expect(read(line('LATTE', '3,00'), line('2x1,50'))).toEqual(latte)
    expect(read(line('2', 'x', '1,50'), line('LATTE', '3,00'))).toEqual(latte)
    expect(read(line('LATTE'), line('2', 'x', '1,50'))).toEqual(latte)
    expect(read(line('LATTE'), line('2', 'x', '1,50', '3,00'))).toEqual(latte)
    expect(read(line('2', 'x', '1,50', '3,00'), line('LATTE'))).toEqual(latte)
  })

  it('gives a quantity to the item that costs that much, not to a heading above it', () => {
    expect(read(line('FRUTTA'), line('2', 'x', '1,50'), line('MELE', '3,00'))).toEqual([['MELE', 2, 3]])
    expect(read(line('LATTE'), line('2', 'x', '1,50'), line('MELE', '1,00'))).toEqual([['LATTE', 2, 3], ['MELE', 1, 1]])
    expect(read(line('LATTE'), line('2', 'x', '1,50'), line('TOTALE', '3,00'))).toEqual([['LATTE', 2, 3]])
  })

  it('reads a quantity row that ends in a VAT code', () => {
    expect(read(line('LATTE', '3,00'), line('2', 'x', '1,50', 'A'))).toEqual([['LATTE', 2, 3]])
    expect(read(line('Milch', '2,58', 'B'), line('2', 'x', '1,29B'))).toEqual([['Milch', 2, 2.58]])
    expect(read(line('BANANE'), line('0,620', 'kg', 'x', '1,99', 'EUR/kg', '1,23', 'A'))).toEqual([['BANANE', 1, 1.23]])
  })

  it('takes a total before tax as a subtotal', () => {
    const lines = [line('Bread', '1.00'), line('Total before tax', '1.00'), line('Tax', '0.07'), line('TOTAL', '1.07')]
    expect(readReceiptLines(lines)).toMatchObject({ items: [{ name: 'Bread' }], total: 1.07 })
  })

  it("keeps the line's printed total when the quantity doesn't divide it evenly", () => {
    expect(read(line('MELA'), line('3', 'x', '0,33', '1,00'))).toEqual([['MELA', 3, 1]])
  })

  it('keeps what is charged on top: service, cover, delivery and tip', () => {
    const names = ['Coperto', 'Service', 'Delivery', 'Tip']
    expect(read(...names.map((n) => line(n, '2,00'))).map(([n]) => n)).toEqual(names)
  })

  it('reads a weight on its own row as one item', () => {
    const mele = [['MELE', 1, 1.23]]
    expect(read(line('MELE', '1,23'), line('0,620', 'kg', 'x', '1,99'))).toEqual(mele)
    expect(read(line('MELE'), line('0,620', 'kg', 'x', '1,99', '€/kg', '1,23'))).toEqual(mele)
    expect(read(line('MELE'), line('0,620', 'kg', 'x', '1,99', '€/kg'))).toEqual(mele)
  })

  it('takes the price beside a "2x" item as the price of them all', () => {
    expect(extractItems([line('3', 'x', 'Milk', '1,00')])).toEqual([
      { name: 'Milk', unit_price: 0.33, quantity: 3, total_price: 1 },
    ])
  })

  it('reads prices with signs, codes, thousands and small misreads', () => {
    const prices = { '€1,50': 1.5, '1,50€': 1.5, '$3.00': 3, '1,29A': 1.29, '2,49*': 2.49, '1.299,00': 1299, '1,299.00': 1299, '1,5O': 1.5 }
    for (const [text, value] of Object.entries(prices)) expect(read(line('X', text))).toEqual([['X', 1, value]])
    expect(read(line('X', '1,', '50'))).toEqual([['X', 1, 1.5]])
    expect(read(line('X', '€', '1,50'))).toEqual([['X', 1, 1.5]])
    expect(read(line('ACQUA', '1,50L'))).toEqual([])
  })

  it('reads a name with its price on the next row, and several words in one piece', () => {
    expect(read(line('LATTE FRESCO'), line('1,80'))).toEqual([['LATTE FRESCO', 1, 1.8]])
    expect(read(line('LATTE FRESCO 1,80'))).toEqual([['LATTE FRESCO', 1, 1.8]])
  })
})
