import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import InviteLink from './InviteLink'

// The QR code is generated via a dynamic import('qrcode') (see the
// component's own comment — lazy, first-open-only) rather than a static
// one, but it mocks the same way: vi.mock() covers a module regardless of
// how it's later imported. The component calls `QRCode.toDataURL(...)`
// directly on the awaited namespace (no `.default`), so the mock factory
// returns `toDataURL` as a plain named export to match.
const { mockToDataURL } = vi.hoisted(() => ({ mockToDataURL: vi.fn() }))
vi.mock('qrcode', () => ({ toDataURL: mockToDataURL }))

function stubShare(impl) {
  Object.defineProperty(navigator, 'share', { value: impl, configurable: true })
}
function stubClipboard(impl) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: impl }, configurable: true })
}

function renderLink(props) {
  return render(<InviteLink inviteUrl="https://spesa.app/join/abc123" groupName="Beach Trip" {...props} />)
}

beforeEach(() => {
  mockToDataURL.mockReset().mockResolvedValue('data:image/png;base64,fakeqr')
})

afterEach(() => {
  delete navigator.share
  delete navigator.clipboard
})

const codeButton = () => screen.getByRole('button', { name: 'QR code' })

describe('InviteLink — the QR code', () => {
  it('stays away until it is asked for', () => {
    renderLink()
    expect(codeButton()).toHaveAttribute('aria-expanded', 'false')
    expect(mockToDataURL).not.toHaveBeenCalled()
  })

  it('says it is being made, then shows it', async () => {
    const user = userEvent.setup({ delay: null })
    let made
    mockToDataURL.mockReturnValue(new Promise((resolve) => (made = resolve)))
    renderLink()

    await user.click(codeButton())
    expect(codeButton()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Generating QR code…')).toBeInTheDocument()
    await waitFor(() => expect(mockToDataURL).toHaveBeenCalledWith('https://spesa.app/join/abc123', { width: 220, margin: 1 }))
    made('data:image/png;base64,fakeqr')
    expect(await screen.findByAltText('QR code to join this group')).toHaveAttribute('src', 'data:image/png;base64,fakeqr')
  })

  it('is made once, and kept when closed and opened again', async () => {
    const user = userEvent.setup({ delay: null })
    renderLink()

    await user.click(codeButton())
    await screen.findByAltText('QR code to join this group')
    await user.click(codeButton())
    expect(codeButton()).toHaveAttribute('aria-expanded', 'false')
    await user.click(codeButton())
    expect(screen.getByAltText('QR code to join this group')).toBeInTheDocument()
    expect(mockToDataURL).toHaveBeenCalledOnce()
  })

  it('says so and closes when it fails to load; the link can still be shared', async () => {
    const user = userEvent.setup({ delay: null })
    mockToDataURL.mockRejectedValue(new Error('Failed to fetch dynamically imported module'))
    renderLink()

    await user.click(codeButton())
    expect(await screen.findByText(/Couldn’t load the QR code/)).toBeInTheDocument()
    expect(codeButton()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('button', { name: 'Share an invite link' })).toBeEnabled()
  })
})

it('has nothing to share before the link is there, or while offline', () => {
  const { rerender } = renderLink({ inviteUrl: '' })
  expect(screen.getByRole('button', { name: 'Share an invite link' })).toBeDisabled()
  expect(codeButton()).toBeDisabled()
  rerender(<InviteLink inviteUrl="https://spesa.app/join/abc123" groupName="Beach Trip" disabled />)
  expect(screen.getByRole('button', { name: 'Share an invite link' })).toBeDisabled()
})

describe('InviteLink — sharing', () => {
  it('shares the invite link and message via navigator.share when available', async () => {
    const user = userEvent.setup({ delay: null })
    const share = vi.fn().mockResolvedValue(undefined)
    stubShare(share)
    renderLink()

    await user.click(screen.getByRole('button', { name: 'Share an invite link' }))

    expect(share).toHaveBeenCalledWith({ title: 'Join Beach Trip on Spesa', text: 'https://spesa.app/join/abc123' })
    expect(screen.queryByText('Copied to clipboard!')).not.toBeInTheDocument()
  })

  it('falls back to copying, with a status message, when navigator.share is unavailable', async () => {
    const user = userEvent.setup({ delay: null })
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubClipboard(writeText)
    renderLink()

    await user.click(screen.getByRole('button', { name: 'Share an invite link' }))

    expect(writeText).toHaveBeenCalledWith('https://spesa.app/join/abc123')
    expect(await screen.findByText('Copied to clipboard!')).toBeInTheDocument()
  })

  it("says so when the link can't be shared or copied, instead of doing nothing", async () => {
    const user = userEvent.setup({ delay: null })
    stubClipboard(vi.fn().mockRejectedValue(new Error('denied')))
    renderLink()

    await user.click(screen.getByRole('button', { name: 'Share an invite link' }))

    expect(await screen.findByText(/Couldn’t share or copy the link/)).toBeInTheDocument()
  })
})
