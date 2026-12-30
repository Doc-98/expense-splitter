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
