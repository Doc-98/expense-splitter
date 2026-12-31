import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import WelcomeDrawer from './WelcomeDrawer'

const leave = vi.hoisted(() => vi.fn())
vi.mock('../lib/leaveGroup', () => ({ snapshotAndRemoveMember: leave }))

const member = { id: 'gm1', userId: 'me' }
const Home = () => <p>Home: {useLocation().state?.notice}</p>
async function open(props) {
  const onClose = vi.fn()
  render(
    <MemoryRouter initialEntries={['/groups/g1']}>
      <Routes>
        <Route
          path="/groups/:id"
          element={
            <WelcomeDrawer group={{ id: 'g1', name: 'Household' }} member={member} categories={[]} names={['Marta', 'Luca']} back={false} onClose={onClose} {...props} />
          }
        />
        <Route path="/" element={<Home />} />
      </Routes>
    </MemoryRouter>
  )
  await screen.findByRole('dialog', {}, { timeout: 2000 })
  return { user: userEvent.setup({ delay: null }), onClose }
}

beforeEach(() => {
  leave.mockReset().mockResolvedValue()
})

describe('the welcome to a group', () => {
  it('says who is in it and how it starts, and closes with "Look around"', async () => {
    const { user, onClose } = await open()
    expect(screen.getByRole('heading', { name: 'Welcome to Household' })).toBeInTheDocument()
    expect(screen.getByText('With Marta and Luca.')).toBeInTheDocument()
    expect(screen.getByText(/You start all even/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Look around' }))
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(leave).not.toHaveBeenCalled()
  })

  it('takes you out of the wrong group and back home', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Not my group, take me out' }))
    expect(leave).toHaveBeenCalledExactlyOnceWith({ groupId: 'g1', groupName: 'Household', member, categories: [] })
    expect(await screen.findByText("Home: You're out of Household.")).toBeInTheDocument()
  })

  it("asks once and can't be closed while it's taking you out", async () => {
    leave.mockReturnValue(new Promise(() => {}))
    const { user, onClose } = await open()
    const out = screen.getByRole('button', { name: 'Not my group, take me out' })
    fireEvent.click(out)
    fireEvent.click(out)
    expect(leave).toHaveBeenCalledOnce()
    await user.keyboard('{Escape}')
    await user.click(document.querySelector('.drawer-backdrop'))
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Taking you out…' })).toBeInTheDocument()
  })

  it('stays, saying why, when that fails', async () => {
    leave.mockRejectedValue(new Error('Nope'))
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Not my group, take me out' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Nope')
    expect(screen.getByRole('button', { name: 'Not my group, take me out' })).toBeEnabled()
  })

  it('claims nothing about how it starts for somebody who is back', async () => {
    await open({ back: true })
    expect(screen.getByRole('heading', { name: 'Welcome back to Household' })).toBeInTheDocument()
    expect(screen.queryByText(/all even/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /take me out/ })).not.toBeInTheDocument()
  })
})
