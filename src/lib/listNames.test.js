import { expect, it } from 'vitest'
import { listNames } from './listNames'

it('lists names in a sentence, and counts the ones past a few', () => {
  expect(listNames(['Marta'])).toBe('Marta')
  expect(listNames(['Marta', 'Luca', 'Sofia'])).toBe('Marta, Luca and Sofia')
  expect(listNames(['a', 'b', 'c', 'd', 'e', 'f'])).toBe('a, b, c, d, e and f')
  expect(listNames(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe('a, b, c, d, e and 2 others')
})
