import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import SecretSettingsSection from './SecretSettingsSection'

const PAYMENT_KEY = 'spesa-payment-look'
const HISTORY_KEY = 'spesa-history-look'

function mockReducedMotion(reduced) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }))
}

function blockStorage() {
  const refuse = () => {
    throw new DOMException('The operation is insecure.', 'SecurityError')
  }
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(refuse)
}

beforeEach(() => {
  localStorage.clear()
  mockReducedMotion(true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('SecretSettingsSection — payment & history looks (brief point 33)', () => {
  it('shows "Record a payment" with "Face to face" pressed by default, alongside "Slip" and "Circle"', () => {
    render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)

    expect(screen.getByText('Record a payment')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Face to face' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Slip' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Circle' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows "History" with "By month" pressed by default, alongside "Till roll"', () => {
    render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)

    expect(screen.getByText('History')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'By month' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Till roll' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('saves picked payment and history looks on the device and keeps them on remount', () => {
    const { unmount } = render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Slip' }))
    expect(localStorage.getItem(PAYMENT_KEY)).toBe('slip')
    expect(screen.getByRole('button', { name: 'Slip' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Face to face' })).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(screen.getByRole('button', { name: 'Circle' }))
    expect(localStorage.getItem(PAYMENT_KEY)).toBe('circle')
    expect(screen.getByRole('button', { name: 'Circle' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'Till roll' }))
    expect(localStorage.getItem(HISTORY_KEY)).toBe('roll')
    expect(screen.getByRole('button', { name: 'Till roll' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'By month' })).toHaveAttribute('aria-pressed', 'false')

    unmount()

    render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Circle' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Till roll' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('falls back to "Face to face" and "By month" for unknown stored values', () => {
    localStorage.setItem(PAYMENT_KEY, 'unknown-payment')
    localStorage.setItem(HISTORY_KEY, 'unknown-history')

    render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Face to face' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Slip' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Circle' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'By month' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Till roll' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('does not throw when localStorage is blocked', () => {
    blockStorage()
    expect(() => render(<SecretSettingsSection justFound={false} onHide={vi.fn()} />)).not.toThrow()
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Circle' }))).not.toThrow()
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Till roll' }))).not.toThrow()
  })
})
