import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ImportBankStatement from './ImportBankStatement'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { AiProviderError } from '../lib/aiClients'

const {
  mockFrom,
  mockFetchAllRows,
  mockResolveClassifyStrategy,
  mockClassifyEntries,
  mockCreateDraft,
  mockUpdateDraftReview,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockFetchAllRows: vi.fn(),
  mockResolveClassifyStrategy: vi.fn(),
  mockClassifyEntries: vi.fn(),
  mockCreateDraft: vi.fn(),
  mockUpdateDraftReview: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom } }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => vi.fn(),
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))
vi.mock('../lib/members', () => ({
  fetchAllGroupMembers: () => Promise.resolve([{ id: 'member-me', userId: 'user-me', name: 'Me' }]),
}))
vi.mock('../lib/categories', () => ({
  fetchCategories: () =>
    Promise.resolve([
      { id: 'cat-groceries', name: 'Groceries' },
      { id: 'cat-eating', name: 'Eating out' },
      { id: 'cat-bills', name: 'Bills' },
    ]),
}))
vi.mock('../lib/fetchAllRows', () => ({ fetchAllRows: mockFetchAllRows }))
vi.mock('../lib/bankImportDrafts', () => ({
  fetchDraft: () => Promise.resolve(null),
  createDraft: mockCreateDraft,
  updateDraftReview: mockUpdateDraftReview,
  deleteDraft: () => Promise.resolve(),
}))
vi.mock('../lib/billCategorization', async (importOriginal) => ({
  ...(await importOriginal()),
  resolveClassifyStrategy: mockResolveClassifyStrategy,
  classifyEntries: mockClassifyEntries,
}))

const FALLBACK_SUFFIX = 'No categories were suggested this time — pick them by hand as you go.'

const SAMPLE_CSV = [
  'Date,Description,Amount,Category',
  '2025-03-01,Corner Shop,-12.50,Supermarkets',
  '2025-03-02,City Cafe,-8.00,',
].join('\n')

const SECOND_CSV = [
  'Date,Description,Amount,Category',
  '2025-03-10,Harbor Bakery,-6.40,',
  '2025-03-11,Metro Ticket,-3.20,',
].join('\n')

let nextInsertedId = 1

function makeChain(table) {
  const singleData =
    table === 'groups'
      ? { id: 'group-1', name: 'Personal', is_personal: true }
      : { id: `${table}-${nextInsertedId++}` }
  let insertedRows = []
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    in: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    lte: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    single: vi.fn(() => Promise.resolve({ data: insertedRows[0] || singleData, error: null })),
    maybeSingle: vi.fn(() => Promise.resolve({ data: insertedRows[0] || singleData, error: null })),
    insert: vi.fn((payload) => {
      const list = Array.isArray(payload) ? payload : [payload]
      insertedRows = list.map((row) => ({ id: `${table}-${nextInsertedId++}`, ...row }))
      return chain
    }),
    update: vi.fn(() => chain),
    delete: vi.fn(() => chain),
    then: (resolve, reject) => Promise.resolve({ data: insertedRows, error: null }).then(resolve, reject),
  }
  return chain
}

function renderPage() {
  return render(
    <CurrencyProvider>
      <ImportBankStatement />
    </CurrencyProvider>
  )
}

async function pasteAndSubmitCsv(csv = SAMPLE_CSV) {
  const textarea = await screen.findByLabelText(/Paste the CSV/)
  fireEvent.change(textarea, { target: { value: csv } })
  const button = screen.getByRole('button', { name: 'Use this CSV' })
  await userEvent.click(button)
}

function getReviewNotices(container) {
  return Array.from(container.querySelectorAll('p.status-error'))
}

describe('ImportBankStatement — fatal AI categorization notice (black-box)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    nextInsertedId = 1
    mockFrom.mockImplementation((table) => makeChain(table))
    mockFetchAllRows.mockResolvedValue([])
    mockCreateDraft.mockResolvedValue('draft-1')
    mockUpdateDraftReview.mockResolvedValue(undefined)
    mockResolveClassifyStrategy.mockReturnValue({
      id: 'claude',
      name: 'claude',
      label: 'Claude',
      classify: vi.fn(),
    })
    mockClassifyEntries.mockResolvedValue(new Map())
  })

  it('shows a non-blocking <p class="status-error"> notice on 401 AiProviderError with the error message followed by the fallback text', async () => {
    const errMsg = 'Claude rejected your API key. Double-check it in Scan settings.'
    mockClassifyEntries.mockRejectedValueOnce(new AiProviderError(errMsg, { provider: 'Claude', status: 401 }))

    const { container } = renderPage()
    await pasteAndSubmitCsv()

    await screen.findByText('Corner Shop')
    await waitFor(() => {
      expect(getReviewNotices(container)).toHaveLength(1)
    })

    const notice = getReviewNotices(container)[0]
    expect(notice.tagName).toBe('P')
    expect(notice).toHaveClass('status-error')
    expect(notice.textContent).toContain(errMsg)
    expect(notice.textContent).toContain(FALLBACK_SUFFIX)
    expect(notice.textContent.indexOf(errMsg)).toBeLessThan(notice.textContent.indexOf(FALLBACK_SUFFIX))
  })

  it('produces the exact same notice for 403 as for 401', async () => {
    const errMsg = 'Claude rejected your API key. Double-check it in Scan settings.'

    mockClassifyEntries.mockRejectedValueOnce(new AiProviderError(errMsg, { provider: 'Claude', status: 401 }))
    const first = renderPage()
    await pasteAndSubmitCsv()
    await screen.findByText('Corner Shop')
    await waitFor(() => {
      expect(getReviewNotices(first.container)).toHaveLength(1)
    })
    const notice401 = getReviewNotices(first.container)[0].textContent
    first.unmount()

    mockClassifyEntries.mockRejectedValueOnce(new AiProviderError(errMsg, { provider: 'Claude', status: 403 }))
    const second = renderPage()
    await pasteAndSubmitCsv()
    await screen.findByText('Corner Shop')
    await waitFor(() => {
      expect(getReviewNotices(second.container)).toHaveLength(1)
    })
    const notice403 = getReviewNotices(second.container)[0].textContent

    expect(notice403).toBe(notice401)
    expect(notice403).toContain(errMsg)
    expect(notice403).toContain(FALLBACK_SUFFIX)
  })

  it('shows the model-not-found notice on 404 AiProviderError with the provider message', async () => {
    const errMsg = "Gemini couldn't find the model you've got configured. Check the model name in Scan settings."
    mockClassifyEntries.mockRejectedValueOnce(new AiProviderError(errMsg, { provider: 'Gemini', status: 404 }))

    const { container } = renderPage()
    await pasteAndSubmitCsv()

    await screen.findByText('Corner Shop')
    await waitFor(() => {
      expect(getReviewNotices(container)).toHaveLength(1)
    })

    const notice = getReviewNotices(container)[0]
    expect(notice.textContent).toContain(errMsg)
    expect(notice.textContent).toContain(FALLBACK_SUFFIX)
    expect(notice.textContent.indexOf(errMsg)).toBeLessThan(notice.textContent.indexOf(FALLBACK_SUFFIX))
  })

  it('shows the rate-limit notice on 429 AiProviderError', async () => {
    const errMsg =
      "You've hit Claude's rate limit for now. Wait a bit before trying again, or switch providers in Scan settings."
    mockClassifyEntries.mockRejectedValueOnce(new AiProviderError(errMsg, { provider: 'Claude', status: 429 }))

    const { container } = renderPage()
    await pasteAndSubmitCsv()

    await screen.findByText('Corner Shop')
    await waitFor(() => {
      expect(getReviewNotices(container)).toHaveLength(1)
    })

    const notice = getReviewNotices(container)[0]
    expect(notice.textContent).toContain(errMsg)
    expect(notice.textContent).toContain(FALLBACK_SUFFIX)
    expect(notice.textContent.indexOf(errMsg)).toBeLessThan(notice.textContent.indexOf(FALLBACK_SUFFIX))
  })

  it('keeps review working with Next enabled, preserves starting bank categories, leaves unmapped rows empty, and lets the user pick categories by hand', async () => {
    localStorage.setItem(
      'spesa-bank-category-mappings',
      JSON.stringify({ 'group-1': { supermarkets: 'cat-groceries' } })
    )
    const errMsg = 'Claude rejected your API key. Double-check it in Scan settings.'
    mockClassifyEntries.mockRejectedValueOnce(new AiProviderError(errMsg, { provider: 'Claude', status: 401 }))

    const { container } = renderPage()
    await pasteAndSubmitCsv()

    await screen.findByText('Corner Shop')
    await waitFor(() => {
      expect(getReviewNotices(container)).toHaveLength(1)
    })

    // First row keeps its bank-mapped starting category and Next is enabled
    expect(screen.getByLabelText(/Category/i)).toHaveValue('cat-groceries')
    const nextBtn = screen.getByRole('button', { name: /^Next$/i })
    expect(nextBtn).toBeEnabled()

    // Advancing to the second row works and leaves unmapped row empty
    await userEvent.click(nextBtn)
    await screen.findByText('City Cafe')
    expect(screen.getByLabelText(/Category/i)).toHaveValue('')

    // User can pick a category by hand and finish the import
    await userEvent.selectOptions(screen.getByLabelText(/Category/i), 'cat-eating')
    expect(screen.getByLabelText(/Category/i)).toHaveValue('cat-eating')

    await userEvent.click(screen.getByRole('button', { name: /^Finish$/i }))
    await screen.findByText(/Imported 2 bills/i)
  })

  it.each([
    ['AiProviderError 503 (overloaded)', new AiProviderError('Claude is overloaded right now.', { provider: 'Claude', status: 503 })],
    ['AiProviderError 500 (server error)', new AiProviderError('Claude had an internal error.', { provider: 'Claude', status: 500 })],
    ['AiProviderError 400 (bad request)', new AiProviderError('Claude rejected the request.', { provider: 'Claude', status: 400 })],
    ['AiProviderError without status (timeout)', new AiProviderError('Claude took too long to answer.', { provider: 'Claude' })],
    ['AiProviderError with null status (network)', new AiProviderError('Could not reach Claude.', { provider: 'Claude', status: null })],
    ['plain Error', new Error('Unexpected response format')],
    ['plain Error carrying status 401 (not an AiProviderError)', Object.assign(new Error('Unauthorized'), { status: 401 })],
    ['TypeError', new TypeError('Cannot read properties of undefined')],
  ])('shows NO notice on non-fatal rejection: %s', async (_label, err) => {
    localStorage.setItem(
      'spesa-bank-category-mappings',
      JSON.stringify({ 'group-1': { supermarkets: 'cat-groceries' } })
    )
    mockClassifyEntries.mockRejectedValueOnce(err)

    const { container } = renderPage()
    await pasteAndSubmitCsv()

    await screen.findByText('Corner Shop')
    await waitFor(() => {
      expect(mockClassifyEntries).toHaveBeenCalledTimes(1)
    })
    // Allow microtasks from rejection handler to settle
    await new Promise((r) => setTimeout(r, 0))

    expect(getReviewNotices(container)).toHaveLength(0)
    expect(screen.queryByText(new RegExp(FALLBACK_SUFFIX))).toBeNull()
    expect(screen.getByRole('button', { name: /^Next$/i })).toBeEnabled()
    expect(screen.getByLabelText(/Category/i)).toHaveValue('cat-groceries')
  })

  it('never shows the notice when classifyEntries succeeds', async () => {
    mockClassifyEntries.mockResolvedValueOnce(new Map())

    const { container } = renderPage()
    await pasteAndSubmitCsv()

    await screen.findByText('Corner Shop')
    await waitFor(() => {
      expect(mockClassifyEntries).toHaveBeenCalledTimes(1)
    })

    expect(getReviewNotices(container)).toHaveLength(0)
    expect(screen.queryByText(new RegExp(FALLBACK_SUFFIX))).toBeNull()
  })

  it('does not call classifyEntries or show a notice when no AI categorization strategy is configured', async () => {
    mockResolveClassifyStrategy.mockReturnValue(null)

    const { container } = renderPage()
    await pasteAndSubmitCsv()

    // Without AI, an unmapped bank category prompts for mapping before review
    const continueBtn = await screen.findByRole('button', { name: 'Continue' })
    await userEvent.click(continueBtn)

    await screen.findByText('Corner Shop')
    expect(mockClassifyEntries).not.toHaveBeenCalled()
    expect(getReviewNotices(container)).toHaveLength(0)
  })

  it('preserves a bank category that directly matches a group category name when a fatal AI error occurs', async () => {
    const directMatchCsv = [
      'Date,Description,Amount,Category',
      '2025-03-01,Fresh Market,-19.90,Groceries',
      '2025-03-02,Mystery Shop,-7.50,',
    ].join('\n')
    const errMsg = 'Claude rejected your API key. Double-check it in Scan settings.'
    mockClassifyEntries.mockRejectedValueOnce(new AiProviderError(errMsg, { provider: 'Claude', status: 401 }))

    const { container } = renderPage()
    await pasteAndSubmitCsv(directMatchCsv)

    await screen.findByText('Fresh Market')
    await waitFor(() => {
      expect(getReviewNotices(container)).toHaveLength(1)
    })
    expect(screen.getByLabelText(/Category/i)).toHaveValue('cat-groceries')

    await userEvent.click(screen.getByRole('button', { name: /^Next$/i }))
    await screen.findByText('Mystery Shop')
    expect(screen.getByLabelText(/Category/i)).toHaveValue('')
  })

  it('shows the fatal notice when uploading a CSV file as well as when pasting CSV', async () => {
    const errMsg =
      "You've hit Claude's rate limit for now. Wait a bit before trying again, or switch providers in Scan settings."
    mockClassifyEntries.mockRejectedValueOnce(new AiProviderError(errMsg, { provider: 'Claude', status: 429 }))

    const { container } = renderPage()
    await screen.findByLabelText(/Paste the CSV/)

    const fileInput = container.querySelector('input[type="file"]')
    expect(fileInput).not.toBeNull()
    const file = new File([SAMPLE_CSV], 'statement.csv', { type: 'text/csv' })
    fireEvent.change(fileInput, { target: { files: [file] } })

    await screen.findByText('Corner Shop')
    await waitFor(() => {
      expect(getReviewNotices(container)).toHaveLength(1)
    })

    const notice = getReviewNotices(container)[0]
    expect(notice.textContent).toContain(errMsg)
    expect(notice.textContent).toContain(FALLBACK_SUFFIX)
  })

  it('preserves a category picked by hand while classifyEntries is still in flight when it later fails with a fatal error', async () => {
    let rejectClassify
    mockClassifyEntries.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectClassify = reject
        })
    )

    const { container } = renderPage()
    await pasteAndSubmitCsv()

    await screen.findByText('Corner Shop')
    await waitFor(() => {
      expect(mockClassifyEntries).toHaveBeenCalledTimes(1)
    })

    // User picks a category manually before the AI pass rejects
    await userEvent.selectOptions(screen.getByLabelText(/Category/i), 'cat-bills')
    expect(screen.getByLabelText(/Category/i)).toHaveValue('cat-bills')

    // Now AI pass rejects with 401
    const errMsg = 'Claude rejected your API key. Double-check it in Scan settings.'
    rejectClassify(new AiProviderError(errMsg, { provider: 'Claude', status: 401 }))

    await waitFor(() => {
      expect(getReviewNotices(container)).toHaveLength(1)
    })
    expect(getReviewNotices(container)[0].textContent).toContain(errMsg)
    expect(screen.getByLabelText(/Category/i)).toHaveValue('cat-bills')
  })

  it('does not show a stale fatal notice on the Done screen if the user finishes before an in-flight AI pass rejects', async () => {
    let rejectClassify
    mockClassifyEntries.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectClassify = reject
        })
    )

    const { container } = renderPage()
    await pasteAndSubmitCsv()

    await screen.findByText('Corner Shop')
    await userEvent.click(screen.getByRole('button', { name: /^Next$/i }))
    await screen.findByText('City Cafe')
    await userEvent.click(screen.getByRole('button', { name: /^Finish$/i }))
    await screen.findByText(/Imported 2 bills/i)

    // In-flight pass now rejects with 401 after import already completed
    rejectClassify(
      new AiProviderError('Claude rejected your API key. Double-check it in Scan settings.', {
        provider: 'Claude',
        status: 401,
      })
    )
    await new Promise((r) => setTimeout(r, 0))

    expect(getReviewNotices(container)).toHaveLength(0)
    expect(screen.queryByText(new RegExp(FALLBACK_SUFFIX))).toBeNull()
  })

  it('does not leak a fatal notice into a subsequent import after returning to the page when the next pass succeeds', async () => {
    const errMsg = 'Claude rejected your API key. Double-check it in Scan settings.'
    mockClassifyEntries.mockRejectedValueOnce(new AiProviderError(errMsg, { provider: 'Claude', status: 401 }))

    const first = renderPage()
    await pasteAndSubmitCsv(SAMPLE_CSV)
    await screen.findByText('Corner Shop')
    await waitFor(() => {
      expect(getReviewNotices(first.container)).toHaveLength(1)
    })
    first.unmount()

    mockClassifyEntries.mockResolvedValueOnce(new Map())
    const second = renderPage()
    await pasteAndSubmitCsv(SECOND_CSV)
    await screen.findByText('Harbor Bakery')
    await waitFor(() => {
      expect(mockClassifyEntries).toHaveBeenCalledTimes(2)
    })

    expect(getReviewNotices(second.container)).toHaveLength(0)
    expect(screen.queryByText(new RegExp(FALLBACK_SUFFIX))).toBeNull()
  })
})
