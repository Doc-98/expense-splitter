import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PayerDrawer from './PayerDrawer'
import { CurrencyProvider } from '../context/CurrencyProvider'

const MEMBERS = [
  { id: 'you', name: 'You', active: true, avatarIcon: 'smile' },
  { id: 'marta', name: 'Marta', active: true, avatarIcon: 'star' },
  { id: 'luca', name: 'Luca', active: true, avatarIcon: 'heart' },
]
const nameOf = (id) => MEMBERS.find((m) => m.id === id)?.name ?? id

function installReducedMotion() {
  window.matchMedia = (query) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })
}

function renderPayerDrawer(over = {}) {
  const props = {
    members: MEMBERS,
    nameOf,
    choice: { ids: ['you'], typed: {} },
    total: 48,
    onChange: vi.fn(),
    onClose: vi.fn(),
    ...over,
  }
  const view = render(
    <CurrencyProvider>
      <PayerDrawer {...props} />
    </CurrencyProvider>
  )
  return { ...view, props, user: userEvent.setup({ delay: null }) }
}

beforeEach(installReducedMotion)
afterEach(() => delete window.matchMedia)

describe('who paid', () => {
  it('closes immediately when one person is tapped in single-payer mode', async () => {
    const { user, props } = renderPayerDrawer()
    await user.click(screen.getByRole('button', { name: /Marta/ }))
    await waitFor(() => expect(props.onChange).toHaveBeenCalledWith({ ids: ['marta'], typed: {} }))
    expect(props.onClose).toHaveBeenCalled()
  })

  it('keeps drawer open in multi-payer mode, refuses removing the last person, and tracks amounts', async () => {
    const { user, props } = renderPayerDrawer({ total: 48 })
    await user.click(screen.getByRole('button', { name: 'More than one person paid' }))
    expect(props.onClose).not.toHaveBeenCalled()
    expect(screen.getByText('Tap everyone who paid.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Marta/ }))
    expect(screen.getByRole('button', { name: /Marta/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('What You paid')).toBeInTheDocument()
    expect(screen.getByLabelText('What Marta paid')).toBeInTheDocument()

    // Trying to remove Marta then You should leave one person selected.
    await user.click(screen.getByRole('button', { name: /Marta/ }))
    expect(screen.queryByLabelText('What Marta paid')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /You/ }))
    expect(screen.getByRole('button', { name: /You/ })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: /Marta/ }))
    await user.type(screen.getByLabelText('What You paid'), '10')
    await user.type(screen.getByLabelText('What Marta paid'), '10')
    expect(screen.getByText('€28.00 still to share out.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()

    await user.clear(screen.getByLabelText('What Marta paid'))
    await user.type(screen.getByLabelText('What Marta paid'), '40')
    expect(screen.getByText('€2.00 too much.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()

    // Pressing Escape while unbalanced must not save the broken split.
    await user.keyboard('{Escape}')
    expect(props.onChange).not.toHaveBeenCalled()
    expect(props.onClose).toHaveBeenCalled()
  })

  it('shows the no-total hint for multiple payers when total is 0', async () => {
    const { user } = renderPayerDrawer({ total: 0, choice: { ids: ['you', 'marta'], typed: {} } })
    expect(screen.getByText('Split equally between them, once the bill has a total.')).toBeInTheDocument()
    // One tap is all it takes then: nothing to say about it.
    await user.click(screen.getByRole('button', { name: 'Only one person paid' }))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it("won't take text that isn't an amount as nothing", async () => {
    const { user, props } = renderPayerDrawer({ total: 50, choice: { ids: ['you', 'marta'], typed: {} } })
    const field = screen.getByLabelText('What Marta paid')
    await user.clear(field)
    await user.type(field, '2o')
    expect(screen.getByText("That amount isn't a number.")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
    // Emptied, she shares what's left again.
    await user.clear(field)
    expect(screen.getByText('Adds up to €50.00.')).toBeInTheDocument()
    await user.type(field, '10+')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    expect(props.onChange).not.toHaveBeenCalled()
  })

  it('stays open for more people right after one was picked', async () => {
    delete window.matchMedia // with its usual movements
    const { user, props } = renderPayerDrawer()
    await user.click(screen.getByRole('button', { name: /Marta/ }))
    await user.click(screen.getByRole('button', { name: 'More than one person paid' }))
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(props.onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Marta/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('accepts balanced sum expressions and commits on Done', async () => {
    const { user, props } = renderPayerDrawer({ total: 48, choice: { ids: ['you', 'marta'], typed: {} } })
    await user.type(screen.getByLabelText('What You paid'), '10+5')
    expect(screen.getByText('Adds up to €48.00.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(props.onChange).toHaveBeenCalledWith({ ids: ['you', 'marta'], typed: { you: '10+5' } })
    expect(props.onClose).toHaveBeenCalled()
  })
})
