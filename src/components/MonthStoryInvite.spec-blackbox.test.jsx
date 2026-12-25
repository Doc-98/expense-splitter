import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import MonthStoryInvite from './MonthStoryInvite'
import { clearStorySeen, rememberStorySeen } from '../lib/storySeen'

beforeEach(() => {
  localStorage.clear()
  clearStorySeen()
})

function renderInvite(months, now) {
  return render(
    <MemoryRouter>
      <MonthStoryInvite months={months} now={now} />
    </MemoryRouter>
  )
}

describe('MonthStoryInvite (motion-and-polish brief)', () => {
  it('offers last month story during the first ten days of the month when it has spending', () => {
    renderInvite(['2026-11'], new Date(2026, 11, 1, 10))
    const link = screen.getByRole('link')
    expect(link).toHaveAttribute('href', '/stats/month?m=2026-11')

    const { unmount } = renderInvite(['2026-11'], new Date(2026, 11, 10, 10))
    expect(screen.getAllByRole('link').length).toBeGreaterThanOrEqual(2)
    unmount()
  })

  it('hides the invite after day 10', () => {
    const { container } = renderInvite(['2026-11'], new Date(2026, 11, 11, 10))
    expect(container).toBeEmptyDOMElement()
  })

  it('hides the invite when last month had no spending', () => {
    const { container } = renderInvite(['2026-10'], new Date(2026, 11, 5, 10))
    expect(container).toBeEmptyDOMElement()
  })

  it('hides the invite once last month story has been seen', () => {
    rememberStorySeen('2026-11')
    const { container } = renderInvite(['2026-11'], new Date(2026, 11, 5, 10))
    expect(container).toBeEmptyDOMElement()
  })

  it('handles January rollover to December of the previous year', () => {
    renderInvite(['2025-12'], new Date(2026, 0, 3, 10))
    expect(screen.getByRole('link')).toHaveAttribute('href', '/stats/month?m=2025-12')
  })
})
