import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ImportBankStatement from './ImportBankStatement'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { AiProviderError } from '../lib/aiClients'

const { mockFrom, mockFetchAllRows, mockResolveClassifyStrategy, mockClassifyEntries, mockUpdateDraftReview } = vi.hoisted(
  () => ({
    mockFrom: vi.fn(),
    mockFetchAllRows: vi.fn(),
    mockResolveClassifyStrategy: vi.fn(),
    mockClassifyEntries: vi.fn(),
    mockUpdateDraftReview: vi.fn(),
  })
)

// The page's own queries (the group, the account's other groups) go through
// mockFrom; everything it reads through a lib function is mocked at that
// boundary. The statement parsing, the review logic and the classifier's
// entry keys are the real thing — only the AI call itself is faked.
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
  createDraft: () => Promise.resolve('draft-1'),
  updateDraftReview: mockUpdateDraftReview,
  deleteDraft: () => Promise.resolve(),
}))
vi.mock('../lib/billCategorization', async (importOriginal) => ({
  ...(await importOriginal()),
  resolveClassifyStrategy: mockResolveClassifyStrategy,
  classifyEntries: mockClassifyEntries,
}))

// A made-up statement in the shape of a real bank's export: a generic
// title, the merchant only in the details (wrapped in numbers), the bank's
// own category, and one row of money coming in.
const CSV = `Date,Description,Details,Category,Amount
2026-08-26,Pagamento Pos,EFFETTUATO IL 26/08/2026 MEDIANTE LA CARTA 4000 XXXX PRESSO BAR CENTRALE,Hi-tech e informatica,-4.20
2026-08-25,Coop Centro,,Alimentari,-31.00
2026-08-24,Stipendio,Bonifico a Vostro favore,Entrate varie,1500.00`

// Whatever the page builds on a table resolves to `result` when awaited;
// .single() (the group lookup, and each bill/item the review saves)
// resolves to `single`.
function table(result, single = result) {
  const chain = { single: () => Promise.resolve(single) }
  for (const method of ['select', 'eq', 'in', 'insert', 'update', 'delete']) chain[method] = () => chain
  chain.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject)
  return chain
}

function renderPage() {
  return render(
    <CurrencyProvider>
      <ImportBankStatement />
    </CurrencyProvider>
  )
}

async function pasteStatement() {
  const view = renderPage()
  fireEvent.change(await screen.findByLabelText(/Paste the CSV/), { target: { value: CSV } })
  await userEvent.click(screen.getByRole('button', { name: 'Use this CSV' }))
  return view
}

beforeEach(() => {
  localStorage.clear()
  mockFrom.mockReset().mockImplementation((name) =>
    name === 'groups'
      ? table({ data: { is_personal: true }, error: null })
      : table({ data: [], error: null }, { data: { id: `${name}-1` }, error: null })
  )
  mockFetchAllRows.mockReset().mockResolvedValue([])
  mockResolveClassifyStrategy.mockReset().mockReturnValue(null)
  mockClassifyEntries.mockReset()
  mockUpdateDraftReview.mockReset().mockResolvedValue()
})

describe('ImportBankStatement', () => {
  it("shows the statement's details and the bank's category on the card", async () => {
    localStorage.setItem(
      'spesa-bank-category-mappings',
      JSON.stringify({ 'group-1': { 'hi-tech e informatica': null, alimentari: 'cat-groceries' } })
    )
    await pasteStatement()

    expect(await screen.findByText('Pagamento Pos')).toBeInTheDocument()
    expect(screen.getByText(/PRESSO BAR CENTRALE/)).toBeInTheDocument()
    expect(screen.getByText('Category in the file: Hi-tech e informatica')).toBeInTheDocument()
    expect(screen.getByText('Transaction 1 of 2 (0 reviewed)')).toBeInTheDocument()
  })

  describe('with no AI set up', () => {
    it("asks what the bank's categories mean, only for the ones on spending, and marks the result as the bank's", async () => {
      await pasteStatement()

      expect(await screen.findByText('Hi-tech e informatica')).toBeInTheDocument()
      expect(screen.getByText('Alimentari')).toBeInTheDocument()
      expect(screen.queryByText('Entrate varie')).not.toBeInTheDocument()

      const [, groceriesPicker] = screen.getAllByRole('combobox')
      await userEvent.selectOptions(groceriesPicker, 'cat-groceries')
      await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
      await userEvent.click(await screen.findByRole('button', { name: 'Next' }))

      expect(await screen.findByText('Coop Centro')).toBeInTheDocument()
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue('cat-groceries')
      expect(screen.getByText(/Taken from the category in the file/)).toBeInTheDocument()

      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'cat-eating')
      expect(screen.queryByText(/Taken from the category in the file/)).not.toBeInTheDocument()
      expect(mockClassifyEntries).not.toHaveBeenCalled()
      expect(screen.queryByText(/No categories were suggested/)).not.toBeInTheDocument()
    })
  })

  describe('with an AI set up', () => {
    beforeEach(() => mockResolveClassifyStrategy.mockReturnValue({ id: 'claude', label: 'Claude' }))

    it("skips the matching step and gives the AI the details without their numbers and the bank's category", async () => {
      localStorage.setItem(
        'spesa-bank-category-mappings',
        JSON.stringify({ 'group-1': { 'hi-tech e informatica': 'cat-bills' } })
      )
      mockClassifyEntries.mockReturnValue(new Promise(() => {})) // still thinking
      await pasteStatement()

      // Straight to the review, nothing to match first; the bank's own
      // category fills in until the AI answers.
      expect(await screen.findByText('Pagamento Pos')).toBeInTheDocument()
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue('cat-bills')
      expect(screen.getByText(/Taken from the category in the file/)).toBeInTheDocument()

      const [entries, categoryNames] = mockClassifyEntries.mock.calls[0]
      expect(categoryNames).toEqual(['Groceries', 'Eating out', 'Bills'])
      expect(entries).toEqual([
        {
          title: 'Pagamento Pos',
          details: 'EFFETTUATO IL MEDIANTE LA CARTA PRESSO BAR CENTRALE',
          bankCategory: 'Hi-tech e informatica',
          bankCategoryMappedTo: 'Bills',
        },
        { title: 'Coop Centro', details: null, bankCategory: 'Alimentari', bankCategoryMappedTo: null },
      ])

    })

    it("replaces the bank's category with the AI's answer and says where it came from", async () => {
      localStorage.setItem(
        'spesa-bank-category-mappings',
        JSON.stringify({ 'group-1': { 'hi-tech e informatica': 'cat-bills', alimentari: 'cat-bills' } })
      )
      const { classifyEntryKey } = await vi.importActual('../lib/billCategorization')
      mockClassifyEntries.mockImplementation((entries) =>
        Promise.resolve(
          new Map([
            [classifyEntryKey(entries[0]), 'Eating out'],
            [classifyEntryKey(entries[1]), null],
          ])
        )
      )
      await pasteStatement()

      expect(await screen.findByText(/Suggested by AI/)).toBeInTheDocument()
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue('cat-eating')
      await waitFor(() => expect(mockUpdateDraftReview).toHaveBeenCalled())

      // The AI saw the bank's category for the second one and still
      // couldn't tell: the bank's guess is dropped, not kept.
      await userEvent.click(screen.getByRole('button', { name: 'Next' }))
      expect(await screen.findByText('Coop Centro')).toBeInTheDocument()
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue('')
      expect(screen.getByText(/AI couldn’t tell/)).toBeInTheDocument()
      expect(screen.queryByText(/No categories were suggested/)).not.toBeInTheDocument()
    })

    describe('when the AI pass fails', () => {
      const FALLBACK = 'No categories were suggested this time — pick them by hand as you go.'
      const KEY_REJECTED = 'Claude rejected your API key. Double-check it in Settings → Receipt scan.'
      const notices = (container) => [...container.querySelectorAll('p.status-error')]

      beforeEach(() =>
        localStorage.setItem(
          'spesa-bank-category-mappings',
          JSON.stringify({ 'group-1': { 'hi-tech e informatica': 'cat-bills' } })
        )
      )

      it.each([
        [401, KEY_REJECTED],
        [403, KEY_REJECTED],
        [404, "Claude couldn't find the model you've got configured. Check the model name in Settings → Receipt scan."],
        [429, "You've hit Claude's rate limit for now. Wait a bit before trying again, or switch providers in Settings → Receipt scan."],
      ])('says why no categories were suggested on a %i, and the review carries on', async (status, message) => {
        mockClassifyEntries.mockRejectedValue(new AiProviderError(message, { provider: 'Claude', status }))
        const { container } = await pasteStatement()

        expect(await screen.findByText(new RegExp(FALLBACK))).toBeInTheDocument()
        const [notice, ...others] = notices(container)
        expect(others).toEqual([])
        expect(notice.textContent).toBe(`${message} ${FALLBACK}`)
        // Non-blocking: the card, its starting category and Next all stay as usual.
        expect(screen.getByText('Pagamento Pos')).toBeInTheDocument()
        expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue('cat-bills')
        expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled()
      })

      it.each([
        ['a 503', new AiProviderError('Claude is overloaded right now.', { provider: 'Claude', status: 503 })],
        ['a 500', new AiProviderError('Claude had an internal error.', { provider: 'Claude', status: 500 })],
        ['a 400', new AiProviderError('Claude rejected the request.', { provider: 'Claude', status: 400 })],
        ['a timeout (no status)', new AiProviderError('Claude took too long to answer.', { provider: 'Claude' })],
        ['a plain Error', new Error('Unexpected response format')],
        ['a plain Error carrying status 401', Object.assign(new Error('Unauthorized'), { status: 401 })],
        ['a TypeError', new TypeError('Cannot read properties of undefined')],
      ])('stays quiet about %s', async (_label, err) => {
        mockClassifyEntries.mockRejectedValue(err)
        const { container } = await pasteStatement()

        expect(await screen.findByText('Pagamento Pos')).toBeInTheDocument()
        await waitFor(() => expect(mockClassifyEntries).toHaveBeenCalled())
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(notices(container)).toEqual([])
        expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue('cat-bills')
        expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled()
      })

      it('lets every category be picked by hand and the import finished', async () => {
        mockClassifyEntries.mockRejectedValue(new AiProviderError(KEY_REJECTED, { provider: 'Claude', status: 401 }))
        await pasteStatement()
        expect(await screen.findByText(new RegExp(FALLBACK))).toBeInTheDocument()

        await userEvent.click(screen.getByRole('button', { name: 'Next' }))
        expect(await screen.findByText('Coop Centro')).toBeInTheDocument()
        expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue('')
        await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'cat-groceries')
        await userEvent.click(screen.getByRole('button', { name: 'Finish' }))
        expect(await screen.findByText(/Imported 2 bills/)).toBeInTheDocument()
      })

      it('keeps a category picked by hand while the pass was still running', async () => {
        let rejectPass
        mockClassifyEntries.mockReturnValue(new Promise((_resolve, reject) => (rejectPass = reject)))
        const { container } = await pasteStatement()
        expect(await screen.findByText('Pagamento Pos')).toBeInTheDocument()
        await waitFor(() => expect(mockClassifyEntries).toHaveBeenCalled())

        await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'cat-eating')
        rejectPass(new AiProviderError(KEY_REJECTED, { provider: 'Claude', status: 401 }))

        await waitFor(() => expect(notices(container)).toHaveLength(1))
        expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue('cat-eating')
      })

      it('shows nothing on the done screen when the pass fails after the import finished', async () => {
        let rejectPass
        mockClassifyEntries.mockReturnValue(new Promise((_resolve, reject) => (rejectPass = reject)))
        const { container } = await pasteStatement()
        expect(await screen.findByText('Pagamento Pos')).toBeInTheDocument()
        await userEvent.click(screen.getByRole('button', { name: 'Next' }))
        expect(await screen.findByText('Coop Centro')).toBeInTheDocument()
        await userEvent.click(screen.getByRole('button', { name: 'Finish' }))
        expect(await screen.findByText(/Imported 2 bills/)).toBeInTheDocument()

        rejectPass(new AiProviderError(KEY_REJECTED, { provider: 'Claude', status: 401 }))
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(notices(container)).toEqual([])
      })

      it('says the same for an uploaded CSV file as for a pasted one', async () => {
        mockClassifyEntries.mockRejectedValue(new AiProviderError(KEY_REJECTED, { provider: 'Claude', status: 401 }))
        const { container } = renderPage()
        await screen.findByLabelText(/Paste the CSV/)
        fireEvent.change(container.querySelector('input[type="file"]'), {
          target: { files: [new File([CSV], 'statement.csv', { type: 'text/csv' })] },
        })

        expect(await screen.findByText('Pagamento Pos')).toBeInTheDocument()
        expect(await screen.findByText(new RegExp(FALLBACK))).toBeInTheDocument()
      })
    })

    it('uses the category a merchant was always filed under before, without asking the AI about it', async () => {
      mockFetchAllRows.mockResolvedValue([
        { title: 'Coop Centro', created_at: '2026-06-02', category_id: 'cat-groceries', items: [{ total_price: 12 }] },
        { title: 'COOP CENTRO', created_at: '2026-07-04', category_id: 'cat-groceries', items: [{ total_price: 20 }] },
      ])
      mockClassifyEntries.mockResolvedValue(new Map())
      await pasteStatement()

      expect(await screen.findByText('Pagamento Pos')).toBeInTheDocument()
      expect(mockClassifyEntries.mock.calls[0][0].map((entry) => entry.title)).toEqual(['Pagamento Pos'])

      await userEvent.click(screen.getByRole('button', { name: 'Next' }))
      expect(await screen.findByText('Coop Centro')).toBeInTheDocument()
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue('cat-groceries')
      expect(screen.getByText('Same category as your earlier bills from here.')).toBeInTheDocument()
    })
  })
})
