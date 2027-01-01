import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import GroupDataSection from './GroupDataSection'

const { online, uncategorized, mockFetchDraft } = vi.hoisted(() => ({
  online: { value: true },
  uncategorized: { value: null },
  mockFetchDraft: vi.fn(),
}))

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  useParams: () => ({ groupId: 'g1' }),
}))
vi.mock('../lib/onlineStatus', () => ({ useOnlineStatus: () => ({ isOnline: online.value }) }))
vi.mock('../lib/bankImportDrafts', () => ({ fetchDraft: mockFetchDraft }))
vi.mock('../lib/useUncategorizedCount', () => ({
  useUncategorizedCount: () => uncategorized.value,
  uncategorizedHint: (count) => (count === null ? 'Looking…' : `${count} without one`),
}))

const renderSection = (props) =>
  render(
    <MemoryRouter>
      <GroupDataSection {...props} />
    </MemoryRouter>
  )

beforeEach(() => {
  online.value = true
  uncategorized.value = 4
  mockFetchDraft.mockReset().mockResolvedValue(null)
})

describe('GroupDataSection', () => {
  it('leads to Splitwise and to the older bills, saying how many there are', () => {
    renderSection({ isPersonal: false })
    expect(screen.getByRole('link', { name: /^Bring in bills from Splitwise/ })).toHaveAttribute('href', '/groups/g1/import')
    const older = screen.getByRole('link', { name: /^Sort bills into categories/ })
    expect(older).toHaveAttribute('href', '/groups/g1/categorize')
    expect(older).toHaveTextContent('4 without one')
    expect(screen.getByRole('link', { name: /^Payments among your bills/ })).toHaveAttribute('href', '/groups/g1/payments-among-bills')
    expect(screen.queryByText(/bank statement/)).not.toBeInTheDocument()
    expect(mockFetchDraft).not.toHaveBeenCalled()
  })

  it('offers a bank statement in the personal space', async () => {
    renderSection({ isPersonal: true })
    expect(await screen.findByRole('link', { name: /^Import a bank statement/ })).toHaveAttribute(
      'href',
      '/groups/g1/import-bank-statement'
    )
    expect(screen.queryByText('Payments among your bills')).not.toBeInTheDocument()
  })

  it('resumes one that was left half way, counting only the money that went out', async () => {
    mockFetchDraft.mockResolvedValue({
      transactions: [{ direction: 'debit' }, { direction: 'credit' }, { direction: 'debit' }, { direction: 'debit' }],
      review: [{ reviewed: true }, { reviewed: true }, { reviewed: false }, { reviewed: false }],
    })
    renderSection({ isPersonal: true })
    expect(await screen.findByRole('link', { name: /^Resume your bank statement/ })).toHaveTextContent(
      '2 of 3 transactions left to review'
    )
  })

  it('leads nowhere while offline, and says why', () => {
    online.value = false
    renderSection({ isPersonal: true })
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled()
    expect(screen.getByText('These need a connection.')).toBeInTheDocument()
  })
})
