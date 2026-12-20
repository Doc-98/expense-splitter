// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

const { mockRpc } = vi.hoisted(() => ({ mockRpc: vi.fn() }))

vi.mock('../supabaseClient', () => ({
  supabase: { rpc: mockRpc },
}))

import { requestClaimLink } from './members'

describe('requestClaimLink', () => {
  it('requests or reuses a server-minted claim token via get_or_create_guest_claim_token RPC', async () => {
    mockRpc.mockResolvedValueOnce({ data: 'token-uuid-1', error: null })
    await expect(requestClaimLink('guest-1')).resolves.toBe('token-uuid-1')
    expect(mockRpc).toHaveBeenCalledWith('get_or_create_guest_claim_token', {
      target_member_id: 'guest-1',
    })
  })

  it('rethrows RPC errors', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: new Error('Guest not found') })
    await expect(requestClaimLink('guest-1')).rejects.toThrow('Guest not found')
  })
})
