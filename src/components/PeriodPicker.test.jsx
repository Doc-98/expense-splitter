import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import PeriodPicker from './PeriodPicker'

// Wednesday 18 March 2026; the first bill was on 10 November 2025.
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 2, 18, 12) }))
afterEach(() => vi.useRealTimers())

const onChange = vi.fn()
function Harness({ granularity = 'month', offset = 0, firstDay = new Date(2025, 10, 10) }) {
  const [period, setPeriod] = useState([granularity, offset])
  return (
    <PeriodPicker
      granularity={period[0]}
      offset={period[1]}
      firstDay={firstDay}
      onChange={(...next) => {
        onChange(...next)
        setPeriod(next)
      }}
    />
  )
}
beforeEach(() => onChange.mockReset())

const pill = () => screen.getByRole('button', { name: /Change period/ })
const back = () => screen.getByRole('button', { name: 'Previous period' })
const on = () => screen.getByRole('button', { name: 'Next period' })
const openSheet = () => {
  fireEvent.click(pill())
  return within(screen.getByRole('dialog', { name: 'Show me' }))
}

describe('PeriodPicker', () => {
  it('steps between the first period with anything in it and this one', () => {
    render(<Harness />)
    expect(pill()).toHaveTextContent('March 2026')
    expect(on()).toBeDisabled()
    for (let i = 0; i < 4; i++) fireEvent.click(back())
    expect(pill()).toHaveTextContent('November 2025')
    expect(back()).toBeDisabled()
    fireEvent.click(on())
    expect(pill()).toHaveTextContent('December 2025')
  })

  it('goes with the arrow keys too, except while typing or in the sheet', () => {
    render(
      <>
        <Harness />
        <input aria-label="Search" />
      </>
    )
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenLastCalledWith('month', -1)
    screen.getByLabelText('Search').focus()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    screen.getByLabelText('Search').blur()
    openSheet()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenCalledOnce()
  })

  it('goes straight to a month of another year', () => {
    render(<Harness />)
    const sheet = openSheet()
    expect(sheet.getByRole('button', { name: 'Mar' })).toHaveAttribute('aria-pressed', 'true')
    expect(sheet.getByRole('button', { name: 'Apr' })).toBeDisabled()
    fireEvent.click(sheet.getByRole('button', { name: 'Previous year' }))
    expect(sheet.getByRole('button', { name: 'Oct' })).toBeDisabled()
    fireEvent.click(sheet.getByRole('button', { name: 'Dec' }))
    expect(onChange).toHaveBeenCalledWith('month', -3)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(pill()).toHaveFocus()
  })

  it('lists the weeks that start in a month', () => {
    render(<Harness />)
    const sheet = openSheet()
    fireEvent.click(sheet.getByRole('button', { name: 'Week' }))
    const weeks = [...document.querySelectorAll('.period-choice')]
    expect(weeks).toHaveLength(5) // 2, 9, 16, 23 and 30 March
    expect(weeks.map((w) => w.disabled)).toEqual([false, false, false, true, true])
    fireEvent.click(weeks[1])
    expect(onChange).toHaveBeenCalledWith('week', -1)
  })

  it('offers the years there are, and all time at once', () => {
    render(<Harness />)
    let sheet = openSheet()
    fireEvent.click(sheet.getByRole('button', { name: 'Year' }))
    expect([...document.querySelectorAll('.period-choice')].map((y) => y.textContent)).toEqual(['2025', '2026'])
    fireEvent.click(sheet.getByRole('button', { name: '2025' }))
    expect(onChange).toHaveBeenLastCalledWith('year', -1)
    sheet = openSheet()
    fireEvent.click(sheet.getByRole('button', { name: 'All time' }))
    expect(onChange).toHaveBeenLastCalledWith('all', 0)
    expect(pill()).toHaveTextContent('All time')
    expect(screen.queryByRole('button', { name: 'Previous period' })).not.toBeInTheDocument()
  })

  it('closes with Escape, changing nothing', () => {
    render(<Harness />)
    openSheet()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })
  it('reaches the week the first bill is in, though it starts the month before', () => {
    // 1 October 2025 was a Wednesday: its week starts on 29 September.
    render(<Harness granularity="week" firstDay={new Date(2025, 9, 1)} />)
    const sheet = openSheet()
    for (let i = 0; i < 12; i++) fireEvent.click(sheet.getByRole('button', { name: 'Previous month' }))
    expect(document.querySelector('.period-step-name')).toHaveTextContent('September 2025')
    expect(sheet.getByRole('button', { name: 'Previous month' })).toBeDisabled()
    const weeks = [...document.querySelectorAll('.period-choice')]
    expect(weeks.filter((w) => !w.disabled)).toEqual([weeks.at(-1)])
  })

  it('lists weeks from the first month that has any', () => {
    render(<Harness granularity="year" firstDay={new Date(2026, 2, 3)} />)
    const sheet = openSheet()
    fireEvent.click(sheet.getByRole('button', { name: 'Week' }))
    expect(document.querySelector('.period-step-name')).toHaveTextContent('March 2026')
  })

  it('puts the focus back on the name, to and from all time', () => {
    render(<Harness />)
    fireEvent.click(openSheet().getByRole('button', { name: 'All time' }))
    expect(pill()).toHaveTextContent('All time')
    expect(pill()).toHaveFocus()
    const sheet = openSheet()
    fireEvent.click(sheet.getByRole('button', { name: 'Year' }))
    fireEvent.click(sheet.getByRole('button', { name: '2026' }))
    expect(pill()).toHaveTextContent('2026')
    expect(pill()).toHaveFocus()
  })

  it('still offers this year when the only bill is dated in the next one', () => {
    render(<Harness firstDay={new Date(2027, 4, 1)} />)
    expect(back()).toBeDisabled()
    const sheet = openSheet()
    expect(sheet.getByRole('button', { name: 'Mar' })).toBeEnabled()
    fireEvent.click(sheet.getByRole('button', { name: 'Year' }))
    expect(sheet.getByRole('button', { name: '2026' })).toBeEnabled()
  })
})
