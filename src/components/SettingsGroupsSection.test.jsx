import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import SettingsGroupsSection from './SettingsGroupsSection'
import { settingsGroupsCache, SETTINGS_GROUPS_CACHE_KEY } from '../lib/settingsGroupsCache'

// The empty state links to the groups list, so this renders in a router.
function renderSection() {
  return render(
    <MemoryRouter>
      <SettingsGroupsSection />
    </MemoryRouter>,
  )
}

const { mockFetchSettingsGroupsRows } = vi.hoisted(() => ({ mockFetchSettingsGroupsRows: vi.fn() }))

vi.mock('../lib/prefetchSettings', () => ({ fetchSettingsGroupsRows: mockFetchSettingsGroupsRows }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))

function groupsFixture() {
  return [
    { id: 'group-1', name: 'Beach Trip', memberId: 'member-me-1', isAdmin: true, memberCount: 3 },
    { id: 'group-2', name: 'Roomies', memberId: 'member-me-2', isAdmin: false, memberCount: 1 },
  ]
}

beforeEach(() => {
  mockFetchSettingsGroupsRows.mockReset().mockResolvedValue(groupsFixture())
  // A previous test's load() would otherwise leave this cached in the
  // shared, module-level settingsGroupsCache — this component seeds its
  // initial state straight from that cache, same reasoning
  // GroupPeopleSection.test.jsx documents for groupRosterCache.
  settingsGroupsCache.clear()
  localStorage.clear()
})

describe('SettingsGroupsSection', () => {
  it('paints from settingsGroupsCache before the fetch even resolves', () => {
    settingsGroupsCache.set(SETTINGS_GROUPS_CACHE_KEY, groupsFixture())
    mockFetchSettingsGroupsRows.mockReturnValue(new Promise(() => {})) // never resolves this test

    renderSection()

    // No `await`/`findBy` — asserts the *first* render already has it,
    // seeded from the cache, not the still-pending fetch above.
    expect(screen.getByText('Beach Trip')).toBeInTheDocument()
  })

  it('shows a loading state with nothing cached', () => {
    mockFetchSettingsGroupsRows.mockReturnValue(new Promise(() => {}))
    renderSection()
    expect(screen.getByText('Loading your groups…')).toBeInTheDocument()
  })

  it('shows an empty state once loaded with no groups', async () => {
    mockFetchSettingsGroupsRows.mockResolvedValue([])
    renderSection()
    expect(await screen.findByText("You're not in any groups yet")).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to your groups' })).toHaveAttribute('href', '/')
  })

  it("leads to each group's own settings, saying who's in and where you're the admin", async () => {
    renderSection()
    const beach = await screen.findByRole('link', { name: /^Beach Trip/ })
    expect(beach).toHaveAttribute('href', '/groups/group-1/settings')
    expect(beach).toHaveTextContent('3 people, you’re the admin')
    expect(screen.getByRole('link', { name: /^Roomies/ })).toHaveTextContent(/1 person$/)
  })

  it('shows an error when the initial load fails', async () => {
    mockFetchSettingsGroupsRows.mockRejectedValue(new Error('could not load groups'))
    renderSection()
    expect(await screen.findByText('could not load groups')).toBeInTheDocument()
  })

  it('remembers whether a group keeps its search and filters', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()

    const toggle = screen.getByRole('checkbox', { name: 'Keep my search and filters' })
    expect(toggle).not.toBeChecked()

    await user.click(toggle)
    expect(toggle).toBeChecked()
    expect(JSON.parse(localStorage.getItem('spesa-group-view-preferences')).stickyFilters).toBe(true)
  })
})
