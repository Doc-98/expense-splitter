import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import Drawer from './Drawer'

describe('Drawer locked and leaving behaviour', () => {
  it('stays open on Escape and close interactions while locked', () => {
    const onClose = vi.fn()
    render(
      <Drawer title="Household" onClose={onClose} locked>
        {() => <p>Leaving the group</p>}
      </Drawer>
    )

    const dialog = screen.getByRole('dialog', { name: 'Household' })
    fireEvent.keyDown(dialog, { key: 'Escape' })
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    const backdrop = document.querySelector('.drawer-backdrop, .sheet-backdrop, [data-backdrop]')
    if (backdrop) fireEvent.click(backdrop)
    const closeBtn = screen.queryByRole('button', { name: /close/i })
    if (closeBtn) fireEvent.click(closeBtn)

    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Household' })).toBeInTheDocument()
  })

  it('closes on Escape again once unlocked', async () => {
    const onClose = vi.fn()
    const { rerender } = render(
      <Drawer title="Household" onClose={onClose} locked>
        {() => <p>Leaving the group</p>}
      </Drawer>
    )

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Household' }), { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()

    rerender(
      <Drawer title="Household" onClose={onClose} locked={false}>
        {() => <p>Leaving the group</p>}
      </Drawer>
    )

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Household' }), { key: 'Escape' })
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('removes the dialog from screen readers immediately when closing, even if a leaving picture remains', () => {
    function Harness() {
      const [open, setOpen] = useState(true)
      return (
        <>
          <button type="button" onClick={() => setOpen(false)}>
            Dismiss
          </button>
          {open && (
            <Drawer title="Household" onClose={() => setOpen(false)}>
              {() => <p>Welcome content</p>}
            </Drawer>
          )}
        </>
      )
    }

    render(<Harness />)
    expect(screen.getByRole('dialog', { name: 'Household' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('dialog', { name: 'Household' })).not.toBeInTheDocument()
    // Any animated clone left behind must be hidden from screen readers.
    for (const el of document.body.querySelectorAll('[data-leaving], .is-leaving')) {
      expect(el).toHaveAttribute('aria-hidden', 'true')
    }
  })
})
