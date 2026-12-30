import { expect, it, vi } from 'vitest'
import { uncategorizedHint } from './useUncategorizedCount'

vi.mock('../supabaseClient', () => ({ supabase: {} }))

it.each([
  [null, 'The ones without a category'],
  [0, 'All of them have one'],
  [1, '1 has no category yet'],
  [12, '12 have no category yet'],
])('%s: %s', (count, words) => expect(uncategorizedHint(count)).toBe(words))
