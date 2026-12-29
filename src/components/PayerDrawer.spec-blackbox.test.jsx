import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PayerDrawer from './PayerDrawer'
import { CurrencyProvider } from '../context/CurrencyProvider'

const MEMBERS = [
  { id: 'you', name: 'You', active: true, avatarIcon: null },
  { id: 'marta', name: 'Marta', active: true, avatarIcon: null },
  { id: 'luca', name: 'Luca', active: true, avatarIcon: null },
]
const nameOf = (id) => MEMBERS.find((m) => m.id === id)?.name ?? id

function renderDrawer(props) {
  const onChange = props.onChange ?? vi.fn()
  const onClose = props.onClose ?? vi.fn()
  const utils = render(
    <CurrencyProvider>
      <PayerDrawer
        members={MEMBERS}
        nameOf={nameOf}
        choice={props.choice}
        total={props.total}
        onChange={onChange}
        onClose={onClose}
      />
    </CurrencyProvider>,
  )
  return { ...utils, onChange, onClose }
}

describe('PayerDrawer (black-box refunds)', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  })

  afterEach(() => {
    delete window.matchMedia
  })

  it('shows minus before symbol for a -€10.00 refund split between two payers and allows Done', async () => {
    const user = userEvent.setup()
    const { onClose } = renderDrawer({
      choice: { ids: ['you', 'marta'], typed: {} },
      total: -10,
    })

    expect(screen.getByText('Adds up to -€10.00.')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('€-')

    const done = screen.getByRole('button', { name: 'Done' })
    expect(done).toBeEnabled()
    await user.click(done)

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('calls onChange and onClose when Done is clicked after editing a refund split', async () => {
    const user = userEvent.setup()
    const { onChange, onClose } = renderDrawer({
      choice: { ids: ['you', 'marta'], typed: {} },
      total: -10,
    })

    await user.type(screen.getByLabelText(/^What you paid$/i), '-4-2')
    const done = screen.getByRole('button', { name: 'Done' })
    expect(done).toBeEnabled()
    await user.click(done)

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('supports typing negative sums like "-4-2" and "-10" with no €- or -€0.00', async () => {
    const user = userEvent.setup()
    renderDrawer({
      choice: { ids: ['you', 'marta'], typed: {} },
      total: -10,
    })

    const youInput = screen.getByLabelText(/^What you paid$/i)
    await user.type(youInput, '-4-2')
    expect(screen.getByText('Adds up to -€10.00.')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('€-')
    expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled()

    await user.clear(youInput)
    await user.type(youInput, '-10')
    expect(screen.getByText('Adds up to -€10.00.')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('-€0.00')
    expect(document.body.textContent).not.toContain('€-')
    expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled()
  })

  it('shows "too much" and disables Done when a refund payer types -12 out of -10', async () => {
    const user = userEvent.setup()
    renderDrawer({
      choice: { ids: ['you', 'marta'], typed: {} },
      total: -10,
    })

    await user.type(screen.getByLabelText(/^What you paid$/i), '-12')

    expect(screen.getByText('€2.00 too much.')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('€-')
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  })

  it('shows "still to share out" and disables Done when typed refund amounts fall short', async () => {
    const user = userEvent.setup()
    renderDrawer({
      choice: { ids: ['you', 'marta'], typed: {} },
      total: -10,
    })

    await user.type(screen.getByLabelText(/^What you paid$/i), '-6')
    await user.type(screen.getByLabelText(/^What Marta paid$/i), '0')

    expect(screen.getByText('€4.00 still to share out.')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('€-')
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  })

  it('disables Done and warns when a typed refund amount is not a number', async () => {
    const user = userEvent.setup()
    renderDrawer({
      choice: { ids: ['you', 'marta'], typed: {} },
      total: -10,
    })

    await user.type(screen.getByLabelText(/^What you paid$/i), 'oops')

    expect(screen.getByText("That amount isn't a number.")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  })

  it('never displays -€0.00 when a refund input rounds to zero', async () => {
    const user = userEvent.setup()
    renderDrawer({
      choice: { ids: ['you', 'marta'], typed: {} },
      total: -10,
    })

    await user.type(screen.getByLabelText(/^What you paid$/i), '-0.001')

    expect(document.body.textContent).not.toContain('-€0.00')
    expect(document.body.textContent).not.toContain('€-')
  })

  it('shows no hint in single-payer mode until "More than one person paid" is selected', async () => {
    const user = userEvent.setup()
    renderDrawer({
      choice: { ids: ['you'], typed: {} },
      total: -10,
    })

    expect(screen.queryByText('Tap everyone who paid.')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'More than one person paid' }))
    expect(screen.getByText('Tap everyone who paid.')).toBeInTheDocument()
  })
})
