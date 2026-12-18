// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { findKeywordClusters } from './keywordClusters'

const group = (key, title, billCount = 1) => ({
  key,
  title,
  billIds: Array.from({ length: billCount }, (_, i) => `${key}-${i}`),
})

describe('findKeywordClusters', () => {
  it('clusters a word repeated across distinct titles', () => {
    const out = findKeywordClusters([
      group('1', 'Lidl - martedì', 2),
      group('2', 'LIDL 12/03', 1),
      group('3', 'Lidl via Roma', 3),
      group('4', 'Pharmacy', 1),
    ])
    expect(out).toEqual([{ keyword: 'lidl', groupKeys: ['1', '2', '3'], billCount: 6 }])
  })

  it('needs at least minGroups distinct title groups', () => {
    expect(findKeywordClusters([group('1', 'Lidl Lidl Lidl'), group('2', 'Coop')])).toEqual([])
  })

  it('counts a word once per group even if repeated inside one title', () => {
    expect(findKeywordClusters([group('1', 'Lidl lidl')], { minGroups: 2 })).toEqual([])
  })

  it('ignores words shorter than minTokenLength and pure numbers', () => {
    const groups = [group('1', 'Bar 2024'), group('2', 'Bar 2024')]
    expect(findKeywordClusters(groups)).toEqual([])
    expect(findKeywordClusters(groups, { minTokenLength: 3 }).map((c) => c.keyword)).toEqual(['bar'])
  })

  it('splits a merchant from an attached number in both directions', () => {
    const out = findKeywordClusters([group('1', 'Lidl24Agosto'), group('2', 'Conad12'), group('3', '12Lidl')])
    expect(out.map((c) => c.keyword)).toEqual(['lidl'])
    expect(out[0].groupKeys).toEqual(['1', '3'])
  })

  it('is Unicode aware: accented letters stay inside a token', () => {
    const out = findKeywordClusters([group('1', 'Caffè Roma'), group('2', 'caffè Torino')])
    expect(out.map((c) => c.keyword)).toEqual(['caffè'])
  })

  it('drops a token that is in too large a share of groups once there are enough groups', () => {
    const groups = [
      group('1', 'Bolletta luce'),
      group('2', 'Bolletta gas'),
      group('3', 'Bolletta acqua'),
      group('4', 'Pizzeria Napoli'),
      group('5', 'Pizzeria Roma'),
      group('6', 'Cinema'),
      group('7', 'Palestra'),
      group('8', 'Dentista'),
    ]
    // 3/8 > 0.25 for bolletta; 2/8 is not above the cap for pizzeria.
    expect(findKeywordClusters(groups).map((c) => c.keyword)).toEqual(['pizzeria'])
    // The cap is off with fewer groups than minGroupsForShareCap.
    expect(findKeywordClusters(groups.slice(0, 5)).map((c) => c.keyword).sort()).toEqual(['bolletta', 'pizzeria'])
    expect(findKeywordClusters(groups, { maxGroupShare: 1 }).map((c) => c.keyword).sort()).toEqual(['bolletta', 'pizzeria'])
  })

  it('sorts by bill count descending and truncates to maxClusters', () => {
    const groups = [
      group('1', 'Alpha one', 1),
      group('2', 'Alpha two', 1),
      group('3', 'Bravo one', 5),
      group('4', 'Bravo two', 5),
      group('5', 'Charlie one', 2),
      group('6', 'Charlie two', 2),
    ]
    const out = findKeywordClusters(groups, { maxClusters: 2, minTokenLength: 5 })
    expect(out.map((c) => c.keyword)).toEqual(['bravo', 'charlie'])
    expect(out.map((c) => c.billCount)).toEqual([10, 4])
  })

  it('returns [] for no groups', () => {
    expect(findKeywordClusters([])).toEqual([])
  })
})
