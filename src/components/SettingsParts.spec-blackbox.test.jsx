import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Cap, Card, Failed, Hold, NameField, Note, Pick, Segments, Toggle } from './SettingsParts'

afterEach(() => {
  vi.useRealTimers()
})

describe('SettingsParts', () => {
  it('renders Card, Cap, Note, and Failed content', () => {
    render(
      <>
        <Cap>Display</Cap>
        <Card>Card body</Card>
        <Note>Helpful note</Note>
        <Failed>Could not load</Failed>
      </>,
    )

    expect(screen.getByText('Display')).toBeInTheDocument()
    expect(screen.getByText('Card body')).toBeInTheDocument()
    expect(screen.getByText('Helpful note')).toBeInTheDocument()
    expect(screen.getByText('Could not load')).toBeInTheDocument()
  })

  it('Toggle renders label, hint, name, checked and disabled states, and fires onChange', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const { rerender } = render(
      <Toggle
        label="Mute this group"
        hint="Only for you"
        name="mute-group"
        checked={false}
        disabled={false}
        onChange={onChange}
      />,
    )

    const control = screen.getByRole('checkbox')
    expect(screen.getByText('Mute this group')).toBeInTheDocument()
    expect(control).not.toBeChecked()
    expect(control).toBeEnabled()
    expect(screen.getByText('Only for you')).toBeInTheDocument()

    await user.click(control)
    expect(onChange).toHaveBeenCalledTimes(1)

    rerender(
      <Toggle
        label="Mute this group"
        hint="Only for you"
        name="mute-group"
        checked
        disabled
        onChange={onChange}
      />,
    )
    expect(screen.getByRole('checkbox')).toBeChecked()
    expect(screen.getByRole('checkbox')).toBeDisabled()
  })

  it('Segments shows the active option and calls onChange when another option is tapped', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <Segments
        label="Settings pages"
        options={[
          ['list', 'Overview'],
          ['strip', 'Strip'],
          ['tiles', 'Tiles'],
        ]}
        value="list"
        onChange={onChange}
      />,
    )

    expect(screen.getByRole('button', { name: 'Overview' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Strip' })).toHaveAttribute('aria-pressed', 'false')

    await user.click(screen.getByRole('button', { name: 'Tiles' }))
    expect(onChange).toHaveBeenCalledWith('tiles')
  })

  it('Pick unfolds into its choices and calls onChange when a choice is selected', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <Pick
        label="Default currency"
        options={[
          ['EUR', 'Euro'],
          ['USD', 'US Dollar'],
        ]}
        value="EUR"
        onChange={onChange}
      />,
    )

    const trigger = screen.getByRole('button', { name: /Default currency/i })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')

    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const usdOption = screen.getByRole('button', { name: /US Dollar/i })
    expect(usdOption.closest('[inert]')).toBeNull()

    await user.click(usdOption)
    expect(onChange).toHaveBeenCalledWith('USD')
  })

  describe('NameField', () => {
    it('shows its save button only when changed and non-empty', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      render(<NameField label="Display name" saveLabel="Save name" saved="Clara" onSave={onSave} />)

      const input = screen.getByLabelText(/Display name/i)
      expect(input).toHaveValue('Clara')
      expect(screen.queryByRole('button', { name: 'Save name' })).not.toBeInTheDocument()

      await user.clear(input)
      expect(screen.queryByRole('button', { name: 'Save name' })).not.toBeInTheDocument()

      await user.type(input, 'Clara')
      expect(screen.queryByRole('button', { name: 'Save name' })).not.toBeInTheDocument()
    })

    it('saves on button click or Enter when changed and non-empty', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      render(<NameField label="Display name" saveLabel="Save name" saved="Clara" onSave={onSave} />)

      const input = screen.getByLabelText(/Display name/i)
      await user.clear(input)
      await user.type(input, 'Bram')
      const saveBtn = screen.getByRole('button', { name: 'Save name' })
      expect(saveBtn).toBeEnabled()

      await user.click(saveBtn)
      await waitFor(() => expect(onSave).toHaveBeenCalledWith('Bram'))

      await user.clear(input)
      await user.type(input, 'Nora{Enter}')
      await waitFor(() => expect(onSave).toHaveBeenCalledWith('Nora'))
    })

    it('shows an error message when saving rejects', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockRejectedValue(new Error('Could not save name'))
      render(<NameField label="Display name" saveLabel="Save name" saved="Clara" onSave={onSave} />)

      const input = screen.getByLabelText(/Display name/i)
      await user.clear(input)
      await user.type(input, 'Bram')
      await user.click(screen.getByRole('button', { name: 'Save name' }))

      expect(await screen.findByText(/Could not save name/i)).toBeInTheDocument()
    })
  })

  describe('Hold', () => {
    it('fires onHeld after pressing for 1.2 seconds with primary pointer button', () => {
      vi.useFakeTimers()
      const onHeld = vi.fn()
      const onAsk = vi.fn()
      render(
        <Hold onHeld={onHeld} onAsk={onAsk}>
          Leave this group
        </Hold>,
      )

      const button = screen.getByRole('button', { name: 'Leave this group' })
      fireEvent.pointerDown(button, { button: 0 })

      act(() => vi.advanceTimersByTime(1199))
      expect(onHeld).not.toHaveBeenCalled()

      act(() => vi.advanceTimersByTime(1))
      expect(onHeld).toHaveBeenCalledTimes(1)
      expect(onAsk).not.toHaveBeenCalled()
    })

    it('does nothing and warns when released or left before 1.2 seconds', () => {
      vi.useFakeTimers()
      const onHeld = vi.fn()
      const { rerender } = render(<Hold onHeld={onHeld}>Delete this group</Hold>)

      const button = screen.getByRole('button', { name: 'Delete this group' })
      fireEvent.pointerDown(button, { button: 0 })
      act(() => vi.advanceTimersByTime(500))
      fireEvent.pointerUp(button, { button: 0 })
      act(() => vi.advanceTimersByTime(1500))

      expect(onHeld).not.toHaveBeenCalled()
      expect(screen.getByText('Keep it pressed until it fills up.')).toBeInTheDocument()

      rerender(<Hold onHeld={onHeld}>Delete all bills</Hold>)
      const nextButton = screen.getByRole('button', { name: 'Delete all bills' })
      fireEvent.pointerDown(nextButton, { button: 0 })
      act(() => vi.advanceTimersByTime(500))
      fireEvent.pointerLeave(nextButton)
      act(() => vi.advanceTimersByTime(1500))

      expect(onHeld).not.toHaveBeenCalled()
      expect(screen.getByText('Keep it pressed until it fills up.')).toBeInTheDocument()
    })

    it('calls onAsk on keyboard click (detail: 0) instead of onHeld', () => {
      const onHeld = vi.fn()
      const onAsk = vi.fn()
      render(
        <Hold onHeld={onHeld} onAsk={onAsk}>
          Delete this group
        </Hold>,
      )

      const button = screen.getByRole('button', { name: 'Delete this group' })
      fireEvent.click(button, { detail: 0 })

      expect(onAsk).toHaveBeenCalledTimes(1)
      expect(onHeld).not.toHaveBeenCalled()
    })

    it('does nothing when disabled or busy', () => {
      vi.useFakeTimers()
      const onHeld = vi.fn()
      const onAsk = vi.fn()
      const { rerender } = render(
        <Hold disabled onHeld={onHeld} onAsk={onAsk}>
          Delete this group
        </Hold>,
      )

      const btn = screen.getByRole('button', { name: 'Delete this group' })
      fireEvent.pointerDown(btn, { button: 0 })
      act(() => vi.advanceTimersByTime(1500))
      fireEvent.click(btn, { detail: 0 })
      expect(onHeld).not.toHaveBeenCalled()
      expect(onAsk).not.toHaveBeenCalled()

      rerender(
        <Hold busy onHeld={onHeld} onAsk={onAsk}>
          Delete this group
        </Hold>,
      )
      const busyBtn = screen.getByRole('button')
      expect(busyBtn).toBeDisabled()
      fireEvent.pointerDown(busyBtn, { button: 0 })
      act(() => vi.advanceTimersByTime(1500))
      fireEvent.click(busyBtn, { detail: 0 })
      expect(onHeld).not.toHaveBeenCalled()
      expect(onAsk).not.toHaveBeenCalled()
    })
  })
})
