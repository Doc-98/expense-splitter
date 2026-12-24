import { afterEach, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { useReceiptPreview } from './useReceiptPreview'
import { readablePhoto } from './readablePhoto'

vi.mock('./readablePhoto', async (original) => ({ ...(await original()), readablePhoto: vi.fn() }))

const JPEG = new File(['x'], 'a.jpg', { type: 'image/jpeg' })
const heic = () => new File(['x'], 'IMG_1.HEIC', { type: 'image/heic' })
URL.createObjectURL = vi.fn((file) => `blob:${file.name}`)
URL.revokeObjectURL = vi.fn()
afterEach(() => vi.clearAllMocks())

it('shows an ordinary photo straight away', () => {
  const { result } = renderHook(() => useReceiptPreview(JPEG))
  expect(result.current.url).toBe('blob:a.jpg')
  expect(readablePhoto).not.toHaveBeenCalled()
})

it('shows a HEIC photo once converted, and lets go of it after', async () => {
  readablePhoto.mockResolvedValue(new File(['x'], 'IMG_1.jpg'))
  const file = heic()
  const { result, unmount } = renderHook(() => useReceiptPreview(file))
  expect(result.current).toMatchObject({ url: null, failed: false })
  await waitFor(() => expect(result.current.url).toBe('blob:IMG_1.jpg'))
  unmount()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:IMG_1.jpg')
})

it("says when a HEIC photo can't be shown", async () => {
  readablePhoto.mockRejectedValue(new Error('no'))
  const file = heic()
  const { result } = renderHook(() => useReceiptPreview(file))
  await waitFor(() => expect(result.current.failed).toBe(true))
})
