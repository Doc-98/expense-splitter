import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLruCache, clearAllLruCaches } from './lruCache'

const STORAGE_KEY = 'test-lru-cache'

afterEach(() => {
  vi.useRealTimers()
  sessionStorage.removeItem(STORAGE_KEY)
})

describe('createLruCache', () => {
  it('evicts the least recently touched entry once past maxEntries', () => {
    const cache = createLruCache(2)
    cache.set('a', 1)
    cache.set('b', 2)
    cache.get('a') // touch 'a' so 'b' becomes least-recently-used
    cache.set('c', 3)
    expect(cache.get('a')).toBe(1)
    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('c')).toBe(3)
  })

  // Writes to sessionStorage are debounced (400ms): fake timers skip the
  // wait, and reading back through a *new* instance only ever sees what's
  // actually landed in storage, same as a real page refresh would.
  it('round-trips a Map value through sessionStorage', () => {
    vi.useFakeTimers()
    const write = createLruCache(5, STORAGE_KEY)
    write.set('k', { myParticipantByGroup: new Map([['g1', 'gm1'], ['g2', 'gm2']]) })
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull() // not yet — debounced
    vi.advanceTimersByTime(400)

    const cached = createLruCache(5, STORAGE_KEY).get('k')
    expect(cached.myParticipantByGroup).toBeInstanceOf(Map)
    expect(cached.myParticipantByGroup.get('g1')).toBe('gm1')
    // The real crash this guards against: calling a Map-only method on
    // what used to silently come back as a plain object.
    expect(() => new Set(cached.myParticipantByGroup.values())).not.toThrow()
  })

  it('round-trips a Set value through sessionStorage', () => {
    vi.useFakeTimers()
    const write = createLruCache(5, STORAGE_KEY)
    write.set('k', { selectedIds: new Set(['b1', 'b2']) })
    vi.advanceTimersByTime(400)

    const cached = createLruCache(5, STORAGE_KEY).get('k')
    expect(cached.selectedIds).toBeInstanceOf(Set)
    expect(cached.selectedIds.has('b1')).toBe(true)
  })

  it('starts empty rather than throwing when sessionStorage holds corrupt JSON', () => {
    sessionStorage.setItem(STORAGE_KEY, '{not valid json')
    const cache = createLruCache(5, STORAGE_KEY)
    expect(cache.get('anything')).toBeUndefined()
  })
})

describe('lruCache registry & clearAllLruCaches', () => {
  it('auto-registers every cache created via createLruCache and clears both memory and sessionStorage', () => {
    const cacheA = createLruCache(3, 'spesa-test-bb-a')
    const cacheB = createLruCache(3) // in-memory only

    cacheA.set('k1', { secret: 'user-a' })
    cacheB.set('k2', { searchQuery: 'rent' })
    // Seed sessionStorage directly in case persistence is debounced/deferred
    sessionStorage.setItem('spesa-test-bb-a', JSON.stringify([['k1', { secret: 'user-a' }]]))

    expect(cacheA.get('k1')).toEqual({ secret: 'user-a' })
    expect(cacheB.get('k2')).toEqual({ searchQuery: 'rent' })

    clearAllLruCaches()

    expect(cacheA.get('k1')).toBeUndefined()
    expect(cacheB.get('k2')).toBeUndefined()
    expect(sessionStorage.getItem('spesa-test-bb-a')).toBeNull()
  })

  it('preserves standard LRU eviction behavior after clearing', () => {
    const cache = createLruCache(2, 'spesa-test-bb-lru')
    cache.set('a', 1)
    cache.set('b', 2)
    cache.get('a') // promote 'a'
    cache.set('c', 3) // evicts 'b'

    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('a')).toBe(1)
    expect(cache.get('c')).toBe(3)

    clearAllLruCaches()
    expect(cache.get('a')).toBeUndefined()
    expect(cache.get('c')).toBeUndefined()

    // Still usable after clear
    cache.set('d', 4)
    expect(cache.get('d')).toBe(4)
  })
})
