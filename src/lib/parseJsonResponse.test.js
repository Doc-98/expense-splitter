// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseJsonResponse } from './parseJsonResponse'

describe('parseJsonResponse', () => {
  it('parses a bare JSON object or array', () => {
    expect(parseJsonResponse('{"items":[{"name":"Milk"}]}')).toEqual({ items: [{ name: 'Milk' }] })
    expect(parseJsonResponse(' [1, 2, 3] ')).toEqual([1, 2, 3])
  })

  it('treats an empty or missing answer as an empty object', () => {
    expect(parseJsonResponse('')).toEqual({})
    expect(parseJsonResponse('   ')).toEqual({})
    expect(parseJsonResponse(undefined)).toEqual({})
    expect(parseJsonResponse(null)).toEqual({})
  })

  it('strips a ```json fence, whatever the case of the language tag', () => {
    expect(parseJsonResponse('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(parseJsonResponse('```JSON\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(parseJsonResponse('```Json {"a":1}```')).toEqual({ a: 1 })
  })

  it('strips a bare ``` fence with no language tag', () => {
    expect(parseJsonResponse('```\n[{"i":0,"c":"Food"}]\n```')).toEqual([{ i: 0, c: 'Food' }])
  })

  it('finds a fenced block surrounded by prose', () => {
    const raw = 'Here are the items I found:\n\n```json\n{"items":[]}\n```\n\nLet me know if you need more.'
    expect(parseJsonResponse(raw)).toEqual({ items: [] })
  })

  it('extracts the outermost object when the model adds prose without a fence', () => {
    const raw = 'Sure! {"transactions":[{"amount":12.5,"note":"a {brace} in text"}]} Hope this helps.'
    expect(parseJsonResponse(raw)).toEqual({ transactions: [{ amount: 12.5, note: 'a {brace} in text' }] })
  })

  it('extracts the outermost array when that is what opens first', () => {
    expect(parseJsonResponse('Result: [{"a":1},{"b":2}] done')).toEqual([{ a: 1 }, { b: 2 }])
  })

  it('recovers JSON from a fence that never closed', () => {
    expect(parseJsonResponse('```json\n{"a":[1,2]}')).toEqual({ a: [1, 2] })
  })

  it('throws a readable error when there is no JSON at all', () => {
    expect(() => parseJsonResponse('I could not read this receipt.')).toThrow("Could not parse the model's response as JSON")
  })

  it('throws when the JSON is truncated mid-way', () => {
    expect(() => parseJsonResponse('{"items":[{"name":"Milk"},{"name":"Bre')).toThrow(/Could not parse/)
  })
})
