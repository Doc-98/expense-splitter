import { describe, expect, it } from 'vitest'
import { listNames } from './listNames'

describe('listNames', () => {
  it('returns an empty string for no names', () => {
    expect(listNames([])).toBe('')
  })

  it('returns a single name as-is', () => {
    expect(listNames(['Marta'])).toBe('Marta')
  })

  it('joins two names with "and"', () => {
    expect(listNames(['Marta', 'Luca'])).toBe('Marta and Luca')
  })

  it('lists up to six names without collapsing', () => {
    const three = listNames(['Marta', 'Luca', 'Nadia'])
    expect(three).toContain('Marta')
    expect(three).toContain('Luca')
    expect(three).toContain('Nadia')
    expect(three).toMatch(/and Nadia$/)
    expect(three).not.toMatch(/other/i)

    const six = listNames(['Marta', 'Luca', 'Nadia', 'Paolo', 'Elena', 'Sara'])
    for (const name of ['Marta', 'Luca', 'Nadia', 'Paolo', 'Elena', 'Sara']) {
      expect(six).toContain(name)
    }
    expect(six).not.toMatch(/other/i)
  })

  it('collapses extra names past six with singular "and 1 other"', () => {
    const result = listNames(['Marta', 'Luca', 'Nadia', 'Paolo', 'Elena', 'Sara', 'Davide'])
    for (const name of ['Marta', 'Luca', 'Nadia', 'Paolo', 'Elena', 'Sara']) {
      expect(result).toContain(name)
    }
    expect(result).not.toContain('Davide')
    expect(result).toMatch(/and 1 other$/)
  })

  it('collapses extra names past six with plural "and N others"', () => {
    const result = listNames(['Marta', 'Luca', 'Nadia', 'Paolo', 'Elena', 'Sara', 'Davide', 'Chiara'])
    for (const name of ['Marta', 'Luca', 'Nadia', 'Paolo', 'Elena', 'Sara']) {
      expect(result).toContain(name)
    }
    expect(result).not.toContain('Davide')
    expect(result).not.toContain('Chiara')
    expect(result).toMatch(/and 2 others$/)
  })
})
