// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseJsonResponse } from '../parseJsonResponse'

describe('parseJsonResponse — plain JSON & markdown fences', () => {
  it('parses a plain JSON object', () => {
    expect(parseJsonResponse('{"items":[{"name":"Milk","price":2.5}]}')).toEqual({
      items: [{ name: 'Milk', price: 2.5 }],
    })
  })

  it('parses a plain JSON array', () => {
    expect(parseJsonResponse('[{"name":"Bread","price":1.8}]')).toEqual([
      { name: 'Bread', price: 1.8 },
    ])
  })

  it('parses JSON with leading and trailing whitespace/newlines', () => {
    expect(parseJsonResponse('\n  \t {"ok": true} \n\r\n')).toEqual({ ok: true })
  })

  it('strips lowercase ```json fences', () => {
    const raw = '```json\n{"total": 14.5, "items": []}\n```'
    expect(parseJsonResponse(raw)).toEqual({ total: 14.5, items: [] })
  })

  it('strips uppercase ```JSON fences', () => {
    const raw = '```JSON\n{"total": 14.5, "items": [{"name": "Pasta"}]}\n```'
    expect(parseJsonResponse(raw)).toEqual({ total: 14.5, items: [{ name: 'Pasta' }] })
  })

  it('strips mixed-case ```Json and ```jSoN fences', () => {
    expect(parseJsonResponse('```Json\n{"a": 1}\n```')).toEqual({ a: 1 })
    expect(parseJsonResponse('```jSoN\n[1, 2, 3]\n```')).toEqual([1, 2, 3])
  })

  it('strips bare ``` fences with no language tag and handles CRLF line endings', () => {
    expect(parseJsonResponse('```\r\n{"a": 1, "b": "two"}\r\n```')).toEqual({ a: 1, b: 'two' })
  })

  it('extracts JSON inside uppercase fences even when prose wraps the fence', () => {
    const raw = [
      'Sure! Here is the structured receipt data:',
      '',
      '```JSON',
      '{"store": "Corner Market", "items": [{"name": "Apples", "total_price": 3.4}]}',
      '```',
      '',
      'Let me know if anything looks off.',
    ].join('\n')

    expect(parseJsonResponse(raw)).toEqual({
      store: 'Corner Market',
      items: [{ name: 'Apples', total_price: 3.4 }],
    })
  })
})

describe('parseJsonResponse — leading/trailing prose & nested structures', () => {
  it('extracts a JSON object preceded by leading prose', () => {
    const raw = 'Here is the parsed receipt:\n{"items":[{"name":"Espresso","total_price":2.2}]}'
    expect(parseJsonResponse(raw)).toEqual({
      items: [{ name: 'Espresso', total_price: 2.2 }],
    })
  })

  it('extracts a JSON object followed by trailing prose', () => {
    const raw = '{"items":[{"name":"Espresso","total_price":2.2}]}\nNote: tax was already included.'
    expect(parseJsonResponse(raw)).toEqual({
      items: [{ name: 'Espresso', total_price: 2.2 }],
    })
  })

  it('extracts a JSON object surrounded by both leading and trailing prose', () => {
    const raw = 'Analysis complete:\n\n{"title":"Lunch","total":18.5}\n\nHope that helps!'
    expect(parseJsonResponse(raw)).toEqual({ title: 'Lunch', total: 18.5 })
  })

  it('extracts a JSON array surrounded by leading and trailing prose', () => {
    const raw =
      'Found 2 entries:\n[{"date":"2026-04-01","amount":12.5},{"date":"2026-04-02","amount":7.25}]\nDone.'
    expect(parseJsonResponse(raw)).toEqual([
      { date: '2026-04-01', amount: 12.5 },
      { date: '2026-04-02', amount: 7.25 },
    ])
  })

  it('extracts the outermost object when it contains nested arrays and objects', () => {
    const raw =
      'Output: {"meta":{"store":"Bistro","tags":["food","dinner"]},"items":[{"name":"Soup","parts":[{"a":1}]}]} end'
    expect(parseJsonResponse(raw)).toEqual({
      meta: { store: 'Bistro', tags: ['food', 'dinner'] },
      items: [{ name: 'Soup', parts: [{ a: 1 }] }],
    })
  })

  it('extracts the outermost array when it contains nested objects', () => {
    const raw = 'Items: [{"a":1,"nested":{"x":[1,2]}},{"b":2}] — verified.'
    expect(parseJsonResponse(raw)).toEqual([{ a: 1, nested: { x: [1, 2] } }, { b: 2 }])
  })
})

describe('parseJsonResponse — tricky string contents', () => {
  it('preserves braces and brackets inside JSON string values', () => {
    const raw = 'Result: {"note":"price {incl. tax} [EUR]","name":"A } B ] C","ok":true} thanks!'
    expect(parseJsonResponse(raw)).toEqual({
      note: 'price {incl. tax} [EUR]',
      name: 'A } B ] C',
      ok: true,
    })
  })

  it('handles escaped quotes combined with braces inside string values', () => {
    const raw = 'Parsed: {"name":"Chef\\"s {Special} \\"Dish\\"","price":15.5} finished.'
    expect(parseJsonResponse(raw)).toEqual({
      name: 'Chef"s {Special} "Dish"',
      price: 15.5,
    })
  })

  it('handles escaped backslashes immediately before closing quotes', () => {
    const raw = 'Here: {"label":"A\\\\","items":[{"name":"B\\\\"}]} done'
    expect(parseJsonResponse(raw)).toEqual({
      label: 'A\\',
      items: [{ name: 'B\\' }],
    })
  })

  it('preserves Unicode and currency symbols inside JSON', () => {
    const raw = 'Receipt: {"store":"Café €5","item":"Crème brûlée"} ok'
    expect(parseJsonResponse(raw)).toEqual({
      store: 'Café €5',
      item: 'Crème brûlée',
    })
  })

  it('handles trailing prose containing brackets after an object', () => {
    const raw = 'Parsed:\n{"items":[{"name":"Tea","price":2.0}]}\n[confidence: high]'
    expect(parseJsonResponse(raw)).toEqual({
      items: [{ name: 'Tea', price: 2.0 }],
    })
  })
})

describe('parseJsonResponse — malformed, empty, and non-JSON inputs', () => {
  // Contract (confirmed by the implementer, 2026-12-18): an empty or
  // missing answer is an empty object, not an error — every caller reads
  // `.items || []` / `.transactions || []` / `.results || []`, so "the model
  // said nothing" lands as "nothing found", same as before this branch.
  it('treats empty or whitespace-only input as an empty object', () => {
    expect(parseJsonResponse('')).toEqual({})
    expect(parseJsonResponse('   \n\t  ')).toEqual({})
  })

  it('throws on plain prose with no JSON', () => {
    expect(() => parseJsonResponse('Sorry, I could not read this receipt image.')).toThrow()
  })

  it('throws on truncated or syntactically invalid JSON', () => {
    expect(() => parseJsonResponse('{"items": [{"name": "Milk"')).toThrow()
    expect(() => parseJsonResponse('```JSON\n{invalid: json}\n```')).toThrow()
  })

  it('treats null or undefined input as an empty object', () => {
    expect(parseJsonResponse(null)).toEqual({})
    expect(parseJsonResponse(undefined)).toEqual({})
  })
})
