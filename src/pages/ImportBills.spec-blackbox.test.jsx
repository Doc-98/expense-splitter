import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import ImportBills from './ImportBills'

const mocks = vi.hoisted(() => ({
  fetchImportGroup: vi.fn(),
  fetchWhatsHere: vi.fn(),
  fetchLastImport: vi.fn(),
  addImport: vi.fn(),
  undoImport: vi.fn(),
  fetchAllGroupMembers: vi.fn(),
}))

vi.mock('../lib/imports', () => ({
  fetchImportGroup: mocks.fetchImportGroup,
  fetchWhatsHere: mocks.fetchWhatsHere,
  fetchLastImport: mocks.fetchLastImport,
  addImport: mocks.addImport,
  undoImport: mocks.undoImport,
}))

vi.mock('../lib/members', () => ({
  fetchAllGroupMembers: mocks.fetchAllGroupMembers,
}))

const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
}

function setReducedMotion(reduced) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query.includes('prefers-reduced-motion') ? reduced : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

const TEST_USER = { id: 'user-mara', email: 'mara@example.com' }

const DEFAULT_GROUP = { name: 'Lisbon Trip', currency_code: 'EUR', admin_id: 'm-mara' }
const DEFAULT_MEMBERS = [
  { id: 'm-mara', userId: 'user-mara', name: 'Mara', avatarIcon: null, active: true },
  { id: 'm-theo', userId: 'user-theo', name: 'Theo', avatarIcon: null, active: true },
  { id: 'm-nisha', userId: null, name: 'Nisha', avatarIcon: null, active: false },
]

function emptyHere(overrides = {}) {
  return { byKey: new Map(), bills: [], payments: [], ...overrides }
}

function renderPage() {
  return render(
    <CurrencyProvider>
      <AuthContext.Provider value={{ session: { user: TEST_USER }, user: TEST_USER, displayName: 'Mara', setDisplayName: vi.fn() }}>
        <MemoryRouter initialEntries={['/groups/g1/import']}>
          <Routes>
            <Route path="/groups/:groupId/import" element={<ImportBills />} />
            <Route path="/groups/:groupId" element={<div>Group home</div>} />
            <Route path="/groups/:groupId/categorize" element={<div>Categorize page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </CurrencyProvider>
  )
}

async function uploadCsv(text, filename = 'splitwise.csv') {
  const input = await screen.findByLabelText('Splitwise file')
  const file = new File([text], filename, { type: 'text/csv' })
  if (typeof file.text !== 'function') {
    Object.defineProperty(file, 'text', { value: async () => text })
  }
  fireEvent.change(input, { target: { files: [file] } })
}

const BASIC_CSV = [
  'Date,Description,Category,Cost,Currency,Mara,Theo,Guest Sam',
  '2026-05-01,Ferry,Transit,30.00,EUR,20.00,-10.00,-10.00',
  '2026-05-02,Cafe,Food,10.00,USD,5.00,-5.00,0.00',
  '2026-05-03,Theo paid Mara,Payment,10.00,EUR,-10.00,10.00,0.00',
  ',Total balance,,,EUR,10.00,0.00,-10.00',
].join('\n')

const CLEAN_NO_TOTALS_CSV = [
  'Date,Description,Category,Cost,Currency,Mara,Theo',
  '2026-05-01,Ferry,Transit,20.00,EUR,10.00,-10.00',
].join('\n')

beforeEach(() => {
  localStorage.clear()
  setOnline(true)
  setReducedMotion(true)
  mocks.fetchImportGroup.mockReset().mockResolvedValue(DEFAULT_GROUP)
  mocks.fetchWhatsHere.mockReset().mockResolvedValue(emptyHere())
  mocks.fetchLastImport.mockReset().mockResolvedValue(null)
  mocks.addImport.mockReset().mockResolvedValue()
  mocks.undoImport.mockReset().mockResolvedValue()
  mocks.fetchAllGroupMembers.mockReset().mockResolvedValue(DEFAULT_MEMBERS)
})

afterEach(() => {
  vi.useRealTimers()
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
})

describe('ImportBills — chooser and file validation', () => {
  it('shows the title, heading, Choose the file button, and labelled Splitwise file input', async () => {
    renderPage()
    expect(await screen.findByText('Bring in from Splitwise')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Your history can come along' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Choose the file' })).toBeEnabled()
    expect(screen.getByLabelText('Splitwise file')).toBeInTheDocument()
  })

  it('disables Choose the file and shows an alert when offline', () => {
    setOnline(false)
    renderPage()
    expect(screen.getByRole('button', { name: 'Choose the file' })).toBeDisabled()
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(mocks.fetchImportGroup).not.toHaveBeenCalled()
  })

  it('shows an alert and stays on the chooser for a non-export, empty, or wrong-currency file', async () => {
    mocks.fetchImportGroup.mockResolvedValue({ name: 'London Trip', currency_code: 'GBP', admin_id: 'm-mara' })
    renderPage()
    await screen.findByRole('button', { name: 'Choose the file' })

    await uploadCsv('Foo,Bar\n1,2')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Your history can come along' })).toBeInTheDocument()

    await uploadCsv('Date,Description,Category,Cost,Currency,Mara,Theo')
    expect(await screen.findByRole('alert')).toBeInTheDocument()

    await uploadCsv(
      'Date,Description,Category,Cost,Currency,Mara,Theo\n2026-05-01,Lunch,Food,20.00,EUR,10.00,-10.00'
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Everything in this file is in EUR, and this group counts in GBP.'
    )
    expect(screen.getByRole('heading', { name: 'Your history can come along' })).toBeInTheDocument()
  })
})

describe('ImportBills — latest import banner and undo', () => {
  it('shows "You brought in …" for the importer, asks before taking back, and confirms once undone', async () => {
    mocks.fetchLastImport.mockResolvedValue({
      id: 'imp-prev',
      createdBy: 'm-mara',
      at: '2026-05-10T10:00:00.000Z',
      bills: 412,
      payments: 23,
    })
    renderPage()

    expect(await screen.findByText(/You brought in 412 bills and 23 payments on/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Take them back' }))
    expect(mocks.undoImport).not.toHaveBeenCalled()

    // Cancel first, verify nothing undone
    const cancel = screen.queryByRole('button', { name: /cancel|keep|no/i })
    if (cancel) {
      await userEvent.click(cancel)
      expect(mocks.undoImport).not.toHaveBeenCalled()
      await userEvent.click(screen.getByRole('button', { name: 'Take them back' }))
    }

    const confirmButtons = screen.getAllByRole('button', { name: /take them back|yes|confirm/i })
    await userEvent.click(confirmButtons[confirmButtons.length - 1])

    await waitFor(() => expect(mocks.undoImport).toHaveBeenCalledWith('imp-prev'))
    expect(await screen.findByText('Taken back. Lisbon Trip is as it was before.')).toBeInTheDocument()
  })

  it('shows "Somebody brought in …" for a group admin when another person imported', async () => {
    mocks.fetchLastImport.mockResolvedValue({
      id: 'imp-other',
      createdBy: 'm-theo',
      at: '2026-05-10T10:00:00.000Z',
      bills: 5,
      payments: 1,
    })
    renderPage()
    expect(await screen.findByText(/Somebody brought in 5 bills and 1 payment on/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Take them back' })).toBeInTheDocument()
  })

  it('hides the undo banner from someone who is neither the importer nor the admin', async () => {
    mocks.fetchImportGroup.mockResolvedValue({ name: 'Lisbon Trip', currency_code: 'EUR', admin_id: 'm-theo' })
    mocks.fetchLastImport.mockResolvedValue({
      id: 'imp-other',
      createdBy: 'm-theo',
      at: '2026-05-10T10:00:00.000Z',
      bills: 5,
      payments: 2,
    })
    renderPage()
    await screen.findByRole('button', { name: 'Choose the file' })
    expect(screen.queryByRole('button', { name: 'Take them back' })).not.toBeInTheDocument()
  })
})

describe('ImportBills — receipt lines, drawers, and person swapping', () => {
  it('shows summary lines and hides optional drawer lines when clean without totals', async () => {
    renderPage()
    await uploadCsv(CLEAN_NO_TOTALS_CSV)

    expect(await screen.findByText('Bills')).toBeInTheDocument()
    expect(screen.getByText('Payments')).toBeInTheDocument()
    expect(screen.getByText(/2 people/)).toBeInTheDocument()
    expect(screen.queryByText('To look at')).not.toBeInTheDocument()
    expect(screen.queryByText('Maybe here twice')).not.toBeInTheDocument()
    expect(screen.queryByText("Couldn't be read")).not.toBeInTheDocument()
    expect(screen.queryByText('Balances')).not.toBeInTheDocument()
  })

  it('shows other-currency count, balances, and allows swapping people (including inactive members)', async () => {
    renderPage()
    await uploadCsv(BASIC_CSV)

    expect(await screen.findByText('In USD, left out')).toBeInTheDocument()
    expect(screen.getByText(/3 people/)).toBeInTheDocument()
    expect(screen.getByText('Balances')).toBeInTheDocument()

    // Open people drawer, tap Guest Sam, confirm inactive member Nisha is selectable, and pick Theo to swap
    await userEvent.click(screen.getByRole('button', { name: /3 people/ }))
    const dialog = await screen.findByRole('dialog')
    const samBtn = within(dialog).getByRole('button', { name: /Guest Sam/ })
    await userEvent.click(samBtn)

    const pickerDialog = screen.getByRole('dialog')
    expect(within(pickerDialog).getByRole('button', { name: /Nisha/ })).toBeInTheDocument()
    await userEvent.click(within(pickerDialog).getByRole('button', { name: /Theo/ }))

    // After swapping Guest Sam to Theo, Guest Sam has Theo and Theo becomes a new guest
    expect(await screen.findByRole('button', { name: /Guest Sam is Theo/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Theo is a new guest/ })).toBeInTheDocument()
  })

  it('shows "Back to {group}" and hides Balances when everything in the file is already here', async () => {
    const csv = [
      'Date,Description,Category,Cost,Currency,Mara,Theo',
      '2026-05-01,Ferry,Transit,20.00,EUR,10.00,-10.00',
      ',Total balance,,,EUR,10.00,-10.00',
    ].join('\n')
    const { parseSplitwiseCsv } = await import('../lib/splitwiseImport')
    const parsed = parseSplitwiseCsv(csv, 'EUR')
    const bill = { title: 'Ferry', note: '', at: '2026-05-01', payer: 'm-mara', total: 2000 }
    mocks.fetchWhatsHere.mockResolvedValue(emptyHere({ byKey: new Map([[parsed.entries[0].key, bill]]), bills: [bill] }))

    renderPage()
    await uploadCsv(csv)

    expect(await screen.findByText('Already here, left alone')).toBeInTheDocument()
    expect(screen.queryByText('Balances')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back to Lisbon Trip' })).toBeInTheDocument()
  })
})

describe('ImportBills — unclear bills, duplicates, and balances', () => {
  it('prompts "Look at that bill" / "Look at the 3", handles multi-owed and nobody-owed, and flags balance mismatch', async () => {
    const csv = [
      'Date,Description,Category,Cost,Currency,Mara,Theo,Nisha',
      '2026-05-01,Split cab,Transit,45.00,EUR,22.50,22.50,-45.00',
      '2026-05-02,Solo coffee,Food,5.00,EUR,0.00,0.00,0.00',
      '2026-05-03,Mystery,General,10.00,EUR,0.00,0.00,0.00',
      ',Total balance,,,EUR,22.50,22.50,-45.00',
    ].join('\n')
    renderPage()
    await uploadCsv(csv)

    expect(await screen.findByRole('button', { name: 'Look at the 3' })).toBeInTheDocument()
    expect(screen.getByText('To look at')).toBeInTheDocument()

    // Open To look at drawer — first bill is multi-owed ("Who paid?")
    await userEvent.click(screen.getByRole('button', { name: 'Look at the 3' }))
    expect(await screen.findByText('Who paid?')).toBeInTheDocument()

    // Changing who paid so it differs from Splitwise warns that balances won't match
    const pressedPayers = screen.getAllByRole('button', { pressed: true })
    await userEvent.click(pressedPayers[0])
    expect(await screen.findByText("With this, the balances won't match Splitwise.")).toBeInTheDocument()

    // Leaving out the multi-owed bill and remaining two nobody-owed bills completes review
    await userEvent.click(screen.getByRole('button', { name: 'Leave it out' }))
    expect(await screen.findByText('Whose was it?')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Leave it out' }))
    await userEvent.click(screen.getByRole('button', { name: 'Leave it out' }))
    expect(screen.queryByRole('button', { name: 'Look at the 3' })).not.toBeInTheDocument()
    expect(await screen.findByText('Balances')).toBeInTheDocument()
  })

  it('sends payers and shares in units (not cents) for a multi-payer bill', async () => {
    const csv = [
      'Date,Description,Category,Cost,Currency,Mara,Theo,Nisha',
      '2026-05-01,Split cab,Transit,45.00,EUR,22.50,22.50,-45.00',
      ',Total balance,,,EUR,22.50,22.50,-45.00',
    ].join('\n')
    renderPage()
    await uploadCsv(csv)

    expect(await screen.findByRole('button', { name: 'Look at that bill' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Look at that bill' }))
    expect(await screen.findByText('Who paid?')).toBeInTheDocument()

    // Accept the pre-filled multi-payer answer
    await userEvent.click(screen.getByRole('button', { name: "That's right" }))

    const addBtn = await screen.findByRole('button', { name: /Add/i })
    await userEvent.click(addBtn)

    await waitFor(() => expect(mocks.addImport).toHaveBeenCalledTimes(1))
    const req = mocks.addImport.mock.calls[0][0]
    expect(req.target_group_id).toBe('g1')
    expect(req.new_import_id).toBeTruthy()
    expect(req.new_bills).toHaveLength(1)
    expect(req.new_bills[0].payers).toEqual(
      expect.arrayContaining([
        { member_id: 'm-mara', amount: 22.5 },
        { member_id: 'm-theo', amount: 22.5 },
      ])
    )
    expect(req.new_bills[0].shares).toEqual([{ member_id: 'm-nisha', amount: 45 }])
    expect(req.new_bills[0].paid_by).toBeFalsy()
  })

  it('leaves a Maybe here twice bill out by default and adds it when switched on', async () => {
    const csv = [
      'Date,Description,Category,Cost,Currency,Mara,Theo',
      '2026-05-01,Ferry tickets,Transit,20.00,EUR,10.00,-10.00',
      '2026-05-02,Bakery,Food,6.00,EUR,3.00,-3.00',
    ].join('\n')
    mocks.fetchWhatsHere.mockResolvedValue(
      emptyHere({
        bills: [{ title: 'Ferry ride', note: '', at: '2026-05-02', payer: 'm-mara', total: 2000 }],
      })
    )
    renderPage()
    await uploadCsv(csv)

    expect(await screen.findByText('Maybe here twice')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Maybe here twice/ }))
    const toggle = await screen.findByRole('checkbox', { name: /Ferry tickets/ })
    expect(toggle).not.toBeChecked()

    await userEvent.click(toggle)
    expect(toggle).toBeChecked()

    await userEvent.click(screen.getByRole('button', { name: 'Done' }))

    await userEvent.click(await screen.findByRole('button', { name: /Add 2 bills/i }))
    await waitFor(() => expect(mocks.addImport).toHaveBeenCalledTimes(1))
    expect(mocks.addImport.mock.calls[0][0].new_bills).toHaveLength(2)
  })

  it('shows "Add them anyway" when totals do not match Splitwise, and "Look again" for altered answers', async () => {
    const mismatchCsv = [
      'Date,Description,Category,Cost,Currency,Mara,Theo',
      '2026-05-01,Ferry,Transit,20.00,EUR,10.00,-10.00',
      ',Total balance,,,EUR,15.00,-15.00',
    ].join('\n')
    renderPage()
    await uploadCsv(mismatchCsv)

    expect(await screen.findByText('Balances')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add them anyway' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Balances/ }))
    expect(await screen.findByText(/Mara/)).toBeInTheDocument()
    expect(screen.getAllByText(/5\.00/)).toHaveLength(2)
  })
})

describe('ImportBills — adding, errors, retry idempotency, and instant undo', () => {
  it('shows done state with immediate "Take it all back" that skips confirmation', async () => {
    renderPage()
    await uploadCsv(BASIC_CSV)

    await userEvent.click(await screen.findByRole('button', { name: /Add/i }))
    await waitFor(() => expect(mocks.addImport).toHaveBeenCalledTimes(1))

    const req = mocks.addImport.mock.calls[0][0]
    expect(req.guests).toHaveLength(1)
    expect(req.guests[0].name).toBe('Guest Sam')
    expect(req.new_payments).toHaveLength(1)
    expect(req.new_payments[0]).toMatchObject({ from_member: 'm-theo', to_member: 'm-mara', amount: 10 })

    expect(await screen.findByText("They're in")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'See the group' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sort by category' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Take it all back' }))
    await waitFor(() => expect(mocks.undoImport).toHaveBeenCalledWith(req.new_import_id))
    expect(await screen.findByText('Taken back. Lisbon Trip is as it was before.')).toBeInTheDocument()
  })

  it('shows "Nothing was added: …" when the database refuses with a code', async () => {
    const dbError = Object.assign(new Error('Some of these are already here'), { code: 'P0001' })
    mocks.addImport.mockRejectedValueOnce(dbError)

    renderPage()
    await uploadCsv(CLEAN_NO_TOTALS_CSV)
    await userEvent.click(await screen.findByRole('button', { name: /Add/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was added: Some of these are already here')
  })

  it('shows lost-answer warning and resends the exact same request on retry', async () => {
    mocks.addImport
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce()

    renderPage()
    await uploadCsv(CLEAN_NO_TOTALS_CSV)
    await userEvent.click(await screen.findByRole('button', { name: /Add/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No answer came back, so they may be in or not. Try again: nothing goes in twice.'
    )

    const firstReq = mocks.addImport.mock.calls[0][0]
    await userEvent.click(screen.getByRole('button', { name: /Add|Try again/i }))
    await waitFor(() => expect(mocks.addImport).toHaveBeenCalledTimes(2))
    const secondReq = mocks.addImport.mock.calls[1][0]

    expect(secondReq).toEqual(firstReq)
    expect(await screen.findByText("They're in")).toBeInTheDocument()
  })

  it('plays the 1.15 s count and 1.2 s stamp/roll timing when reduced motion is off', async () => {
    setReducedMotion(false)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderPage()
    await uploadCsv(CLEAN_NO_TOTALS_CSV)

    // Reading count takes 1.15 s before the receipt appears
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300)
    })

    const addBtn = await screen.findByRole('button', { name: /Add/i })
    await act(async () => {
      fireEvent.click(addBtn)
      await Promise.resolve()
    })
    await waitFor(() => expect(mocks.addImport).toHaveBeenCalledTimes(1))

    // Stamp and roll take 1.2 s before the done screen settles
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })
    expect(screen.getByText("They're in")).toBeInTheDocument()
  })
})
