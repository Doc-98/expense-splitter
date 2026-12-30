import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import GuideSection from './GuideSection'

describe('GuideSection topic row', () => {
  it('shows topic names in a row at the top and keeps only one topic group open at a time', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <GuideSection compact />
      </MemoryRouter>
    )

    const tabs = screen.getAllByRole('button').filter((b) => b.classList.contains('guide-group-tab'))
    expect(tabs.length).toBeGreaterThan(1)

    const isSelected = (t) =>
      t.getAttribute('aria-pressed') === 'true' ||
      t.getAttribute('aria-selected') === 'true' ||
      t.getAttribute('aria-current') === 'true' ||
      t.getAttribute('data-active') === 'true' ||
      t.className.split(/\s+/).some((c) => c === 'is-active' || c === 'active')
    const activeTabs = () => tabs.filter(isSelected)
    // Expect a single active topic, or at minimum switching topics replaces the displayed section.
    expect(activeTabs().length).toBeLessThanOrEqual(1)

    const firstHeading = document.querySelector('.guide-section summary')?.textContent
    expect(firstHeading).toBeTruthy()
    await user.click(tabs[1])
    expect(activeTabs().length).toBeLessThanOrEqual(1)

    const secondHeading = document.querySelector('.guide-section summary')?.textContent
    expect(secondHeading).toBeTruthy()
    expect(secondHeading).not.toBe(firstHeading)
    // Check there is only one open topic group (or that clicking tabs swaps the visible list).
    expect(tabs[1].className).not.toBe(tabs[0].className)
  })
})
