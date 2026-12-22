import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import GroupDataSection from './GroupDataSection'

const mockUseOnlineStatus = vi.fn()

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, useParams: () => ({ groupId: 'g1' }) }
})
vi.mock('../lib/onlineStatus', () => ({ useOnlineStatus: () => mockUseOnlineStatus() }))
vi.mock('../lib/bankImportDrafts', () => ({ fetchDraft: vi.fn().mockResolvedValue(null) }))

describe('GroupDataSection', () => {
  it('renders active links when online', () => {
    mockUseOnlineStatus.mockReturnValue({ isOnline: true })
    render(
      <MemoryRouter>
        <GroupDataSection isPersonal={false} />
      </MemoryRouter>
    )
    expect(screen.getByRole('link', { name: /Import bills from Splitwise/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Categorize uncategorized bills/i })).toBeInTheDocument()
  })

  it('disables online-only action rows when offline', () => {
    mockUseOnlineStatus.mockReturnValue({ isOnline: false })
    render(
      <MemoryRouter>
        <GroupDataSection isPersonal />
      </MemoryRouter>
    )
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    expect(screen.getByText('Import bills from Splitwise').closest('[aria-disabled="true"]')).toHaveClass('is-disabled')
    expect(screen.getByText('Categorize uncategorized bills').closest('[aria-disabled="true"]')).toHaveClass('is-disabled')
    expect(screen.getByText('Import a bank statement').closest('[aria-disabled="true"]')).toHaveClass('is-disabled')
  })
})
