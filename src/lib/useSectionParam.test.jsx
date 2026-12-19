import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { resolveSection, useSectionParam } from './useSectionParam'

const IDS = ['profile', 'budgets', 'layout']

function Harness() {
  const [activeId, setActiveId] = useSectionParam(IDS, 'profile')
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <div>
      <span data-testid="active">{activeId}</span>
      <span data-testid="search">{location.search}</span>
      <button onClick={() => setActiveId('layout')}>layout</button>
      <button onClick={() => navigate(-1)}>back</button>
    </div>
  )
}

function renderAt(entries) {
  return render(
    <MemoryRouter initialEntries={entries}>
      <Harness />
    </MemoryRouter>
  )
}

describe('resolveSection', () => {
  it('keeps a known id and falls back to the default for unknown or missing ones', () => {
    expect(resolveSection('budgets', IDS, 'profile')).toBe('budgets')
    expect(resolveSection('nope', IDS, 'profile')).toBe('profile')
    expect(resolveSection(null, IDS, 'profile')).toBe('profile')
  })
})

describe('useSectionParam', () => {
  it('opens on the section named in ?section=', () => {
    renderAt(['/settings?section=budgets'])
    expect(screen.getByTestId('active')).toHaveTextContent('budgets')
  })

  it('uses the default section when the param is missing or unknown', () => {
    renderAt(['/settings?section=bogus'])
    expect(screen.getByTestId('active')).toHaveTextContent('profile')
  })

  it('writes the chosen section to the URL, keeping other params', async () => {
    const user = userEvent.setup({ delay: null })
    renderAt(['/settings?avatar=m1&section=budgets'])
    await user.click(screen.getByText('layout'))
    expect(screen.getByTestId('active')).toHaveTextContent('layout')
    const params = new URLSearchParams(screen.getByTestId('search').textContent)
    expect(params.get('section')).toBe('layout')
    expect(params.get('avatar')).toBe('m1')
  })

  it('replaces the history entry instead of pushing a new one', async () => {
    const user = userEvent.setup({ delay: null })
    renderAt(['/before', '/settings?section=budgets'])
    await user.click(screen.getByText('layout'))
    await user.click(screen.getByText('back'))
    // Back left the page (went to /before) rather than undoing the tab click.
    expect(screen.getByTestId('search')).toHaveTextContent('')
  })
})
