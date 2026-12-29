import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CreateMenu from './CreateMenu'
import NewGroupSheet from './NewGroupSheet'
import { CurrencyProvider } from '../context/CurrencyProvider'

const { mockRpc, online } = vi.hoisted(() => ({
  mockRpc: vi.fn(),
  online: { value: true },
}))

vi.mock('../supabaseClient', () => ({ supabase: { rpc: mockRpc } }))
vi.mock('../lib/onlineStatus', async (original) => ({
  ...(await original()),
  useOnlineStatus: () => ({ isOnline: online.value }),
}))

function MenuHarness({ onNewGroup = vi.fn(), onNewBill = vi.fn() }) {
  const [open, setOpen] = useState(false)
  return <CreateMenu open={open} setOpen={setOpen} onNewGroup={onNewGroup} onNewBill={onNewBill} />
}

beforeEach(() => {
  online.value = true
  mockRpc.mockReset().mockResolvedValue({ data: { id: 'g-new' }, error: null })
  window.matchMedia = (query) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })
})

describe('the main page\'s +', () => {
  it('toggles between Create and Close with aria-expanded and offers New group and New bill', async () => {
    const user = userEvent.setup({ delay: null })
    const onNewGroup = vi.fn()
    const onNewBill = vi.fn()
    render(<MenuHarness onNewGroup={onNewGroup} onNewBill={onNewBill} />)

    const fab = screen.getByRole('button', { name: 'Create' })
    expect(fab).toHaveAttribute('aria-expanded', 'false')

    await user.click(fab)
    expect(screen.getByRole('button', { name: 'Close' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: /^New group/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^New bill/ })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('button', { name: 'Create' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes on Escape, going back to the +', async () => {
    const user = userEvent.setup({ delay: null })
    render(<MenuHarness />)

    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(screen.getByRole('button', { name: 'Close' })).toHaveAttribute('aria-expanded', 'true')
    await user.tab()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Create' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('button', { name: 'Create' })).toHaveFocus()
  })

  it('closes on tapping outside', async () => {
    const user = userEvent.setup({ delay: null })
    render(<MenuHarness />)

    await user.click(screen.getByRole('button', { name: 'Create' }))
    const veil = document.querySelector('.fab-veil')
    expect(veil).toBeInTheDocument()
    await user.click(veil)
    expect(screen.getByRole('button', { name: 'Create' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('disables New group offline and says Needs a connection', async () => {
    online.value = false
    const user = userEvent.setup({ delay: null })
    render(<MenuHarness />)

    await user.click(screen.getByRole('button', { name: 'Create' }))
    const newGroup = screen.getByRole('button', { name: /^New group/ })
    expect(newGroup).toBeDisabled()
    expect(newGroup).toHaveTextContent('Needs a connection')
    expect(screen.getByRole('button', { name: /^New bill/ })).toBeEnabled()
  })
})

describe('a new group', () => {
  it('keeps Create group disabled while blank, calls create_group rpc, and calls onCreated', async () => {
    const user = userEvent.setup({ delay: null })
    const onCreated = vi.fn()
    const onClose = vi.fn()
    render(
      <CurrencyProvider>
        <NewGroupSheet onCreated={onCreated} onClose={onClose} />
      </CurrencyProvider>
    )

    const submit = screen.getByRole('button', { name: 'Create group' })
    expect(submit).toBeDisabled()

    await user.type(screen.getByLabelText('Group name'), '   ')
    expect(submit).toBeDisabled()

    await user.clear(screen.getByLabelText('Group name'))
    await user.type(screen.getByLabelText('Group name'), 'Household')
    expect(submit).toBeEnabled()

    await user.click(submit)
    expect(mockRpc).toHaveBeenCalledWith('create_group', { name: 'Household', currency_code: expect.any(String) })
    expect(onCreated).toHaveBeenCalledTimes(1)
  })

  it('shows the failure inside the drawer and keeps the typed name', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Permission denied' } })
    const user = userEvent.setup({ delay: null })
    const onCreated = vi.fn()
    const onClose = vi.fn()
    render(
      <CurrencyProvider>
        <NewGroupSheet onCreated={onCreated} onClose={onClose} />
      </CurrencyProvider>
    )

    await user.type(screen.getByLabelText('Group name'), 'Trip')
    await user.click(screen.getByRole('button', { name: 'Create group' }))

    expect(await screen.findByText(/Permission denied/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Group name')).toHaveValue('Trip')
    expect(onCreated).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
})
