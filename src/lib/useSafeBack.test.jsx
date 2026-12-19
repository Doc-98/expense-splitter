import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSafeBack } from './useSafeBack'

const { mockNavigate } = vi.hoisted(() => ({ mockNavigate: vi.fn() }))
vi.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }))

function Harness({ fallback }) {
  const goBack = useSafeBack(fallback)
  return <button onClick={goBack}>back</button>
}

afterEach(() => {
  mockNavigate.mockReset()
  window.history.replaceState(null, '')
})

describe('useSafeBack', () => {
  it('goes back in history when there is a previous entry', async () => {
    window.history.replaceState({ idx: 2 }, '')
    render(<Harness />)
    await userEvent.setup({ delay: null }).click(screen.getByText('back'))
    expect(mockNavigate).toHaveBeenCalledWith(-1)
  })

  it('goes to home when the page was opened directly (first history entry)', async () => {
    window.history.replaceState({ idx: 0 }, '')
    render(<Harness />)
    await userEvent.setup({ delay: null }).click(screen.getByText('back'))
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true })
  })

  it('uses the given fallback, e.g. the parent group page', async () => {
    window.history.replaceState({ idx: 0 }, '')
    render(<Harness fallback="/groups/g1" />)
    await userEvent.setup({ delay: null }).click(screen.getByText('back'))
    expect(mockNavigate).toHaveBeenCalledWith('/groups/g1', { replace: true })
  })

  it('goes back when history.state is missing', async () => {
    window.history.replaceState(null, '')
    render(<Harness />)
    await userEvent.setup({ delay: null }).click(screen.getByText('back'))
    expect(mockNavigate).toHaveBeenCalledWith(-1)
  })
})
