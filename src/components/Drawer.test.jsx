import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import ConfirmSheet from './ConfirmSheet'
import Drawer from './Drawer'

function Page({ onClose }) {
  const [asking, setAsking] = useState(false)
  return (
    <Drawer title="Categories" onClose={onClose}>
      {() => (
        <>
          <button type="button" onClick={() => setAsking(true)}>
            Delete
          </button>
          {asking && <ConfirmSheet title="Sure?" confirmLabel="Yes" onConfirm={() => {}} onCancel={() => setAsking(false)} />}
        </>
      )}
    </Drawer>
  )
}

it('closes what is asked on top of it before itself, with Escape', async () => {
  const onClose = vi.fn()
  render(<Page onClose={onClose} />)
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
  fireEvent.keyDown(document.activeElement, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: 'Sure?' })).not.toBeInTheDocument()
  expect(screen.getByRole('dialog', { name: 'Categories' })).not.toHaveAttribute('inert')

  fireEvent.keyDown(document.activeElement, { key: 'Escape' })
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
})

it('gives the focus back in the same step it goes in, to its replacement when what opened it goes too', () => {
  const page = (isOpen, isThere = isOpen) => (
    <>
      {isThere ? <button key="old">Old</button> : <button key="new">New</button>}
      {isOpen && (
        <Drawer title="Choose" onClose={() => {}} returnTo={() => screen.queryByRole('button', { name: 'New' })}>
          {() => null}
        </Drawer>
      )}
    </>
  )
  const { rerender } = render(page(false, true))
  screen.getByRole('button', { name: 'Old' }).focus()
  rerender(page(true))
  rerender(page(false))
  expect(screen.getByRole('button', { name: 'New' })).toHaveFocus()
})

it('gives the focus back to what opened it, unless it is somewhere else already', () => {
  const page = (isOpen) => (
    <>
      <button>Opens it</button>
      <input aria-label="Amount" />
      {isOpen && (
        <Drawer title="Choose" onClose={() => {}}>
          {() => null}
        </Drawer>
      )}
    </>
  )
  const { rerender } = render(page(false))
  const opener = screen.getByRole('button', { name: 'Opens it' })
  opener.focus()
  rerender(page(true))
  expect(screen.getByRole('dialog')).toHaveFocus()
  rerender(page(false))
  expect(opener).toHaveFocus()

  rerender(page(true))
  screen.getByLabelText('Amount').focus()
  rerender(page(false))
  expect(screen.getByLabelText('Amount')).toHaveFocus()
})
