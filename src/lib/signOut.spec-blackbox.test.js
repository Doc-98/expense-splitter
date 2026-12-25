import { beforeEach, describe, expect, it, vi } from 'vitest'
import { signOutAndClearCaches } from './signOut'
import { announceAddedBill, clearAddedBill, useAddedBill } from './addedBill'
import { clearStorySeen, lastStorySeen, rememberStorySeen } from './storySeen'
import { renderHook } from '@testing-library/react'

const { mockSignOut } = vi.hoisted(() => ({
  mockSignOut: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: {
    auth: {
      signOut: mockSignOut,
    },
  },
}))

beforeEach(() => {
  mockSignOut.mockReset().mockResolvedValue({ error: null })
  localStorage.clear()
  sessionStorage.clear()
  clearAddedBill()
  clearStorySeen()
})

describe('signOutAndClearCaches (motion-and-polish brief)', () => {
  it('clears the added bill and which month story was opened on sign-out', async () => {
    rememberStorySeen('2026-11')
    announceAddedBill({ id: 'b1', groupId: 'g1', title: 'Pizza', total: '€20.00' })

    expect(lastStorySeen()).toBe('2026-11')
    expect(renderHook(() => useAddedBill('g1')).result.current).not.toBeNull()

    await signOutAndClearCaches()

    expect(lastStorySeen()).toBeNull()
    expect(localStorage.getItem('spesa-month-story-seen')).toBeNull()
    expect(renderHook(() => useAddedBill('g1')).result.current).toBeNull()
  })
})
