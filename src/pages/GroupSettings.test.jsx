import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom'
import GroupSettings from './GroupSettings'

const { mockIsPersonal } = vi.hoisted(() => ({ mockIsPersonal: { value: false } }))
vi.mock('../supabaseClient', () => {
  const chain = new Proxy(
    {},
    {
      get: (_t, prop) =>
        prop === 'then'
          ? (res) => Promise.resolve({ data: { is_personal: mockIsPersonal.value }, error: null }).then(res)
          : () => chain,
    }
  )
  return { supabase: { from: () => chain, rpc: () => chain } }
})
vi.mock('../components/GroupGeneralSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupMembersSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupGuestsSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupCategoriesSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupSubscriptionsSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupDataSection', () => ({ default: () => <div /> }))
vi.mock('../components/GroupDangerZoneSection', () => ({ default: () => <div /> }))

function Where() {
  const loc = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <div data-testid="where">{loc.pathname + loc.search}</div>
      <button type="button" onClick={() => navigate(-1)}>history-back</button>
    </>
  )
}
function renderAt(entries) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Where />
      <Routes>
        <Route path="/groups/:groupId/settings" element={<GroupSettings />} />
        <Route path="*" element={<div>Elsewhere</div>} />
      </Routes>
    </MemoryRouter>
  )
}
const heading = () => screen.getByRole('heading', { level: 1 })
const where = () => screen.getByTestId('where').textContent
const BASE = '/groups/g1/settings'

beforeEach(() => {
  mockIsPersonal.value = false
})

describe('GroupSettings ?section= sync', () => {
  it('opens the section named in ?section=', () => {
    renderAt([`${BASE}?section=guests`])
    expect(heading()).toHaveTextContent('Guests')
  })

  it('defaults to General when missing', () => {
    renderAt([BASE])
    expect(heading()).toHaveTextContent('General')
  })

  it('defaults to General for an unknown value', () => {
    renderAt([`${BASE}?section=bogus`])
    expect(heading()).toHaveTextContent('General')
  })

  it('selecting a section updates ?section= and keeps other params', async () => {
    const user = userEvent.setup({ delay: null })
    renderAt([`${BASE}?foo=bar`])
    await user.click(screen.getByRole('button', { name: 'Categories' }))
    expect(heading()).toHaveTextContent('Categories')
    expect(where()).toContain('foo=bar')
    expect(where()).toContain('section=categories')
  })

  it('selecting the Danger Zone updates ?section=danger', async () => {
    const user = userEvent.setup({ delay: null })
    renderAt([BASE])
    await user.click(screen.getByRole('button', { name: 'Danger Zone' }))
    expect(where()).toContain('section=danger')
  })

  it('replaces rather than pushes history entries', async () => {
    const user = userEvent.setup({ delay: null })
    renderAt(['/elsewhere', BASE])
    await user.click(screen.getByRole('button', { name: 'Categories' }))
    await user.click(screen.getByRole('button', { name: 'Data' }))
    expect(where()).toContain('section=data')
    await user.click(screen.getByRole('button', { name: 'history-back' }))
    expect(where()).toBe('/elsewhere')
  })

  it('falls back to General on a personal space when ?section=members is requested', async () => {
    mockIsPersonal.value = true
    renderAt([`${BASE}?section=members`])
    await waitFor(() => expect(heading()).toHaveTextContent('General'))
    expect(screen.queryByRole('button', { name: /^members$/i })).not.toBeInTheDocument()
  })
})
