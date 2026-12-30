import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Hold, NameField, Pick } from './SettingsParts'

describe('Hold', () => {
  const onHeld = vi.fn()
  const onAsk = vi.fn()
  const button = () => screen.getByRole('button')
  const wait = (ms) => act(() => vi.advanceTimersByTime(ms))
  beforeEach(() => {
    vi.useFakeTimers()
    onHeld.mockReset()
    onAsk.mockReset()
  })
  afterEach(() => vi.useRealTimers())
  const show = (props) =>
    render(
      <Hold onHeld={onHeld} onAsk={onAsk} {...props}>
        Hold to leave
      </Hold>
    )

  it('does it once, when full, still pressed', () => {
    show()
    fireEvent.pointerDown(button(), { button: 0 })
    wait(1199)
    expect(onHeld).not.toHaveBeenCalled()
    wait(1)
    expect(onHeld).toHaveBeenCalledOnce()
    fireEvent.pointerUp(button())
    fireEvent.click(button(), { detail: 1 })
    wait(5000)
    expect(onHeld).toHaveBeenCalledOnce()
    expect(onAsk).not.toHaveBeenCalled()
  })

  it.each(['pointerUp', 'pointerLeave', 'pointerCancel'])('starts over after %s', (end) => {
    show()
    fireEvent.pointerDown(button(), { button: 0 })
    wait(1000)
    fireEvent[end](button())
    wait(5000)
    expect(screen.getByRole('status')).toHaveTextContent('Keep it pressed until it fills up.')
    fireEvent.pointerDown(button(), { button: 0 })
    wait(1000)
    expect(onHeld).not.toHaveBeenCalled()
  })

  it('does nothing with the right button, while disabled, or once it’s gone', () => {
    const { rerender, unmount } = show()
    fireEvent.pointerDown(button(), { button: 2 })
    wait(2000)
    rerender(
      <Hold onHeld={onHeld} onAsk={onAsk} disabled>
        Hold to leave
      </Hold>
    )
    fireEvent.pointerDown(button(), { button: 0 })
    wait(2000)
    rerender(
      <Hold onHeld={onHeld} onAsk={onAsk}>
        Hold to leave
      </Hold>
    )
    fireEvent.pointerDown(button(), { button: 0 })
    unmount()
    wait(2000)
    expect(onHeld).not.toHaveBeenCalled()
  })

  it('asks for a phone’s screen reader, whose tap has no size', () => {
    show()
    fireEvent(button(), new PointerEvent('pointerdown', { bubbles: true, button: 0, width: 0, height: 0 }))
    wait(2000)
    fireEvent.click(button(), { detail: 1 })
    expect(onAsk).toHaveBeenCalledOnce()
    expect(onHeld).not.toHaveBeenCalled()
  })

  it('keeps its name while busy without words for it', () => {
    show({ busy: true })
    expect(button()).toHaveAccessibleName('Hold to leave')
  })

  it('asks instead without a pointer', () => {
    show()
    fireEvent.click(button(), { detail: 0 })
    expect(onAsk).toHaveBeenCalledOnce()
    expect(onHeld).not.toHaveBeenCalled()
  })
})

describe('NameField', () => {
  const field = (props) => <NameField label="Name" saveLabel="Save" saved="Casa" onSave={() => {}} {...props} />

  it('follows a name that changed elsewhere, unless another is being typed', () => {
    const { rerender } = render(field())
    rerender(field({ saved: 'Casa 2' }))
    expect(screen.getByLabelText('Name')).toHaveValue('Casa 2')
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Mine' } })
    rerender(field({ saved: 'Casa 3' }))
    expect(screen.getByLabelText('Name')).toHaveValue('Mine')
  })

  it('saves with its button or Enter, once it is another name and not empty', () => {
    const onSave = vi.fn()
    render(field({ onSave }))
    const input = screen.getByLabelText('Name')
    const save = screen.getByRole('button', { name: 'Save' })
    for (const value of ['', '   ', 'Casa']) {
      fireEvent.change(input, { target: { value } })
      expect(save).toBeDisabled()
    }
    fireEvent.change(input, { target: { value: 'Home' } })
    fireEvent.click(save)
    expect(onSave).toHaveBeenLastCalledWith('Home')
    fireEvent.change(input, { target: { value: 'Flat' } })
    fireEvent.submit(input.form)
    expect(onSave).toHaveBeenLastCalledWith('Flat')
  })
})

it('Pick folds away once something is picked, with the focus back on its line', () => {
  vi.useFakeTimers()
  const onChange = vi.fn()
  render(
    <Pick
      label="Currency"
      options={[
        ['EUR', '€ EUR'],
        ['JPY', '¥ JPY'],
      ]}
      value="EUR"
      onChange={onChange}
    />
  )
  const line = screen.getByRole('button', { name: 'Currency: € EUR' })
  fireEvent.click(line)
  fireEvent.click(screen.getByRole('button', { name: '¥ JPY' }))
  expect(onChange).toHaveBeenCalledWith('JPY')
  act(() => vi.advanceTimersByTime(300))
  expect(line).toHaveAttribute('aria-expanded', 'false')
  expect(line).toHaveFocus()
  vi.useRealTimers()
})
