import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import GuideSection from './GuideSection'

// The account Settings sections (Settings.jsx's SECTIONS ids) a guide link
// may open — a link to anything else would land on Profile instead.
const SETTINGS_SECTIONS = ['profile', 'groups', 'layout', 'budgets', 'scan', 'guide', 'updates', 'about']

// Compact mode shows one topic group at a time behind a row of tabs; click
// through every tab and collect the links each group's topics hold.
async function allGuideLinks() {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <GuideSection compact />
    </MemoryRouter>
  )
  const tabs = screen.getAllByRole('button').filter((b) => b.classList.contains('guide-group-tab'))
  expect(tabs.length).toBeGreaterThan(1)
  const links = []
  for (const tab of tabs) {
    await user.click(tab)
    for (const details of document.querySelectorAll('.guide-section')) {
      links.push(...within(details).queryAllByRole('link', { hidden: true }))
    }
  }
  return links
}

describe('GuideSection links into Settings', () => {
  it('links each "Settings → …" mention to its section', async () => {
    const links = await allGuideLinks()
    const byText = (text) => links.filter((l) => l.textContent === text).map((l) => l.getAttribute('href'))

    expect(byText('Settings → Groups')).toEqual(['/settings?section=groups'])
    expect(byText('Settings → Groups → Display')).toEqual(['/settings?section=groups'])
    expect(byText('Settings → Profile')).toEqual(['/settings?section=profile'])
    expect(byText('Settings → Budgets')).toEqual(['/settings?section=budgets'])
    expect(byText('Settings → Scan').length).toBeGreaterThanOrEqual(2)
    expect(new Set(byText('Settings → Scan'))).toEqual(new Set(['/settings?section=scan']))
  })

  it('only ever links to a real Settings section', async () => {
    const links = await allGuideLinks()
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) {
      const href = link.getAttribute('href')
      const match = href.match(/^\/settings\?section=([\w-]+)$/)
      expect(match, `${link.textContent} → ${href}`).not.toBeNull()
      expect(SETTINGS_SECTIONS).toContain(match[1])
    }
  })

  it('leaves Group Settings mentions as text (no group to open them in)', async () => {
    const links = await allGuideLinks()
    expect(links.some((l) => /Group Settings/i.test(l.textContent))).toBe(false)
  })
})
