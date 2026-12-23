import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../context/AuthContext'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { billViewCache } from '../lib/billViewCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { groupViewCache } from '../lib/groupViewCache'
import { clearAllLruCaches } from '../lib/lruCache'
import { clearHandoff, clearUnfinished } from '../lib/newBillHandoff'
import { clearCachedPersonalGroupId } from '../lib/personalGroupCache'
import { clearQueue } from '../lib/receiptQueue'
import FloatingBillButtons from '../components/FloatingBillButtons'
import BillView from './BillView'
import NewBill from './NewBill'

const { mockBills, mockSave, mockRemove, mockParse, mockEnqueue, mockRpc, online, savedBills } = vi.hoisted(() => ({
  mockBills: vi.fn(),
  mockSave: vi.fn(),
  mockRemove: vi.fn(),
  mockParse: vi.fn(),
  mockEnqueue: vi.fn(),
  mockRpc: vi.fn(),
  online: { value: true },
  savedBills: new Map(),
}))

const GROUPS = {
  g1: { id: 'g1', name: 'Flat 3B', is_personal: false, currency_code: 'EUR' },
  g2: { id: 'g2', name: 'Lisbon trip', is_personal: false, currency_code: 'GBP' },
  p1: { id: 'p1', name: 'Personal', is_personal: true, currency_code: 'EUR' },
}
const person = (id, name, more = {}) => ({ id, name, userId: `user-${id}`, active: true, isGuest: false, ...more })
const MEMBERS = {
  g1: [person('m1', 'Anna', { userId: 'me' }), person('m2', 'Luca')],
  g2: [person('n1', 'Anna', { userId: 'me' }), person('n2', 'Sofia')],
  p1: [person('p-me', 'Anna', { userId: 'me' })],
}
const CATEGORIES = { g1: [{ id: 'c1', name: 'Groceries', color: '#534195' }], g2: [], p1: [] }

function recordBillInDb(bill) {
  const row = {
    id: bill.id,
    group_id: bill.groupId,
    title: bill.title,
    note: bill.note || null,
    paid_by: bill.paidBy,
    category_id: bill.categoryId || null,
    created_at: bill.createdAt,
    created_by: bill.createdBy,
    is_draft: false,
    items: (bill.items || []).map((it) => ({
      id: it.id,
      bill_id: bill.id,
      name: it.name,
      unit_price: it.unit_price ?? it.total_price,
      quantity: it.quantity ?? 1,
      total_price: it.total_price,
      category_id: it.category_id || null,
      item_shares: (it.buyerIds || []).map((memberId) => ({ member_id: memberId, shares: 1 })),
    })),
  }
  savedBills.set(bill.id, row)
}

function query(table) {
  const q = { table, op: 'select', payload: null, filters: [] }
  const result = () => {
    const idFilter = q.filters.find(([, col]) => col === 'id')?.[2]
    const billIdFilter = q.filters.find(([, col]) => col === 'bill_id')?.[2]
    if (q.op === 'update' && table === 'bills' && idFilter && savedBills.has(idFilter)) {
      Object.assign(savedBills.get(idFilter), q.payload)
      return { data: null, error: null }
    }
    if (q.op === 'update' && table === 'items' && idFilter) {
      for (const b of savedBills.values()) {
        const item = b.items.find((it) => it.id === idFilter)
        if (item) Object.assign(item, q.payload)
      }
      return { data: null, error: null }
    }
    if (q.op !== 'select') return { data: null, error: null }
    if (table === 'groups') return { data: GROUPS[idFilter] || null, error: null }
    if (table === 'bills') return { data: savedBills.has(idFilter) ? structuredClone(savedBills.get(idFilter)) : null, error: null }
    if (table === 'items') {
      const b = savedBills.get(billIdFilter)
      return { data: b ? structuredClone(b.items) : [], error: null }
    }
    return { data: [], error: null }
  }
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: (col, val) => (q.filters.push(['eq', col, val]), chain),
    neq: (col, val) => (q.filters.push(['neq', col, val]), chain),
    in: () => chain,
    single: () => chain,
    maybeSingle: () => chain,
    insert: (payload) => ((q.op = 'insert'), (q.payload = payload), chain),
    update: (payload) => ((q.op = 'update'), (q.payload = payload), chain),
    upsert: (payload) => ((q.op = 'upsert'), (q.payload = payload), chain),
    delete: () => ((q.op = 'delete'), chain),
    then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
  }
  return chain
}

const authListeners = new Set()

vi.mock('../supabaseClient', () => {
  const channel = { on: () => channel, subscribe: () => channel }
  return {
    supabase: {
      rpc: mockRpc,
      from: (table) => query(table),
      channel: () => channel,
      removeChannel: () => {},
      auth: {
        onAuthStateChange: (cb) => {
          authListeners.add(cb)
          return { data: { subscription: { unsubscribe: () => authListeners.delete(cb) } } }
        },
      },
    },
  }
})
vi.mock('../lib/onlineStatus', async (original) => ({
  ...(await original()),
  useOnlineStatus: () => ({ isOnline: online.value }),
}))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: (id) => Promise.resolve(MEMBERS[id] || []) }))
vi.mock('../lib/categories', () => ({ fetchCategories: (id) => Promise.resolve(CATEGORIES[id] || []) }))
vi.mock('../lib/groupViewSnapshot', async (original) => ({ ...(await original()), fetchGroupBills: mockBills }))
vi.mock('../lib/groupsList', async (original) => ({
  ...(await original()),
  fetchMyGroups: () => Promise.resolve([GROUPS.g1, GROUPS.g2]),
}))
vi.mock('../lib/newBill', async (original) => ({ ...(await original()), saveNewBill: mockSave, removeNewBill: mockRemove }))
vi.mock('../lib/offlineOutbox', () => ({ enqueueBillDraft: mockEnqueue }))
vi.mock('../lib/receipt-parsing', async (original) => ({ ...(await original()), parseReceipt: mockParse }))
vi.mock('../components/ScanReceiptButton', () => ({ default: () => null }))
vi.mock('../components/PrintableRecap', () => ({ PrintableBillRecap: () => null }))

const originalMatchMedia = window.matchMedia

function setComputer(isComputer) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: isComputer && /hover:\s*hover|pointer:\s*fine|min-width/i.test(query),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

function Elsewhere() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <div>
      <p>At {location.pathname}</p>
      <p>{location.state?.notice}</p>
      <button type="button" onClick={() => navigate('/groups/g1/bills/new')}>
        Return g1 new bill
      </button>
      <button type="button" onClick={() => navigate('/groups/g2/bills/new')}>
        Open g2 new bill
      </button>
      <button type="button" onClick={() => navigate('/groups/g1')}>
        Go to g1
      </button>
      <FloatingBillButtons groupId={location.pathname.split('/')[2]} />
    </div>
  )
}

function TestApp({ entries, user = { id: 'me', email: 'anna@example.com' } }) {
  return (
    <AuthContext.Provider value={{ user }}>
      <CurrencyProvider>
        <MemoryRouter initialEntries={[].concat(entries)}>
          <Routes>
            <Route path="/bills/new" element={<NewBill />} />
            <Route path="/groups/:groupId/bills/new" element={<NewBill />} />
            <Route path="/groups/:groupId/bills/:billId" element={<BillView />} />
            <Route path="*" element={<Elsewhere />} />
          </Routes>
        </MemoryRouter>
      </CurrencyProvider>
    </AuthContext.Provider>
  )
}

const photo = (name = 'r.jpg', type = 'image/jpeg') => new File([name], name, { type })
const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const dropFiles = (target, files) =>
  fireEvent.drop(target, {
    dataTransfer: { types: ['Files'], files, dropEffect: 'copy' },
  })

async function openNewBill(groupId = 'g1') {
  const view = render(<TestApp entries={[`/groups/${groupId}`, `/groups/${groupId}/bills/new`]} />)
  await screen.findByLabelText('Category')
  return view
}

beforeEach(() => {
  clearQueue()
  clearUnfinished()
  clearHandoff()
  savedBills.clear()
  online.value = true
  mockBills.mockReset().mockResolvedValue([])
  mockRemove.mockReset().mockResolvedValue()
  mockEnqueue.mockReset().mockResolvedValue({ ok: true })
  mockRpc.mockReset().mockResolvedValue({ data: { id: 'p1', currency_code: 'EUR' }, error: null })
  mockSave.mockReset().mockImplementation(async (_sb, bill) => {
    recordBillInDb(bill)
    return { error: null }
  })
  mockParse.mockReset().mockImplementation(async (base64) => ({
    items: [{ name: `Item ${base64.slice(0, 6)}`, unit_price: 5.0, quantity: 1 }],
  }))
  URL.createObjectURL = vi.fn(() => 'blob:photo')
  URL.revokeObjectURL = vi.fn()
  window.matchMedia = originalMatchMedia
})

afterEach(() => {
  clearQueue()
  clearAllLruCaches()
  billViewCache.clear?.()
  clearCachedPersonalGroupId()
  clearHandoff()
  clearUnfinished()
  window.matchMedia = originalMatchMedia
  localStorage.clear()
})

describe('NewBill: adding several receipts (points 1–4)', () => {
  it('phone: Gallery and File allow multiple, Camera stays single; uploading 2 shows What are they? and default A bill for each', async () => {
    const user = userEvent.setup()
    await openNewBill()

    expect(screen.getByLabelText('Receipt from camera')).not.toHaveAttribute('multiple')
    expect(screen.getByLabelText('Receipt from gallery')).toHaveAttribute('multiple')
    expect(screen.getByLabelText('Receipt from file')).toHaveAttribute('multiple')

    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg')])

    expect(await screen.findByText('What are they?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove receipt 1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove receipt 2' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^A bill for each/i })).toBeChecked()
    expect(screen.getByRole('radio', { name: /^One bill/i })).not.toBeChecked()
    expect(screen.getByText('Read them with')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Scan 2 receipts' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument()
  })

  it('single receipt shows Add another receipt, opening Camera/Gallery/File on phone; removing down to 1 hides What are they?', async () => {
    const user = userEvent.setup()
    await openNewBill()

    await user.upload(screen.getByLabelText('Receipt from gallery'), photo('1.jpg'))
    const addAnother = await screen.findByRole('button', { name: 'Add another receipt' })
    await user.click(addAnother)

    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByRole('button', { name: /Camera/i })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: /Gallery/i })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: /File/i })).toBeInTheDocument()

    // Upload a second file from the sheet's gallery input.
    const galleryInput = within(sheet).getByLabelText('Receipt from gallery')
    await user.upload(galleryInput, photo('2.jpg'))

    expect(await screen.findByText('What are they?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Remove receipt 2' }))
    expect(screen.queryByText('What are they?')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add another receipt' })).toBeInTheDocument()
  })

  it('computer: dropping 1 replaces single receipt; dropping multiple adds; caps at 10; rejects bad files keeping good ones', async () => {
    setComputer(true)
    await openNewBill()

    const emptyDrop = screen.getByText(/Drop it here/).parentElement
    dropFiles(emptyDrop, [photo('first.pdf', 'application/pdf')])
    await screen.findByText('first.pdf')
    expect(screen.queryByText('What are they?')).not.toBeInTheDocument()

    // Dropping 1 replaces the single receipt (still only 1).
    dropFiles(screen.getByText('first.pdf'), [photo('replacement.pdf', 'application/pdf')])
    expect(await screen.findByText('replacement.pdf')).toBeInTheDocument()
    expect(screen.queryByText('first.pdf')).not.toBeInTheDocument()
    expect(screen.queryByText('What are they?')).not.toBeInTheDocument()

    // Dropping 2 adds them to the 1 already there → 3 total.
    dropFiles(screen.getByText('replacement.pdf'), [photo('two.jpg'), photo('three.jpg')])
    expect(await screen.findByRole('button', { name: 'Scan 3 receipts' })).toBeInTheDocument()

    // Dropping 1 bad + 1 good adds the good one and names the bad one.
    dropFiles(screen.getByRole('button', { name: 'Remove receipt 1' }), [photo('bad.svg', 'image/svg+xml'), photo('four.jpg')])
    expect(await screen.findByRole('button', { name: 'Scan 4 receipts' })).toBeInTheDocument()
    expect(screen.getByText(/bad\.svg/)).toBeInTheDocument()

    // Dropping 8 more exceeds MAX_RECEIPTS (10): keeps 10 and shows a message.
    const extras = Array.from({ length: 8 }, (_, i) => photo(`extra${i}.jpg`))
    dropFiles(screen.getByRole('button', { name: 'Remove receipt 1' }), extras)
    expect(await screen.findByRole('button', { name: 'Scan 10 receipts' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(/10/)
  })

  it('disables a scan service in Read them with when it cannot read every chosen file', async () => {
    const user = userEvent.setup()
    await openNewBill()

    await user.upload(screen.getByLabelText('Receipt from file'), [
      photo('receipt.jpg', 'image/jpeg'),
      photo('email.txt', 'text/plain'),
    ])

    await screen.findByText('Read them with')
    // Free OCR (spatial) reads photos and PDFs only, so it must be disabled when a .txt is included.
    const onDevice = screen.getByRole('radio', { name: /Free OCR/i })
    expect(onDevice).toBeDisabled()
  })
})

describe('NewBill: One bill mode (points 1, 5, 6)', () => {
  it('scans sequentially with progress, groups items under Photo 1..3 opening photos, hides What are they?, and only reads newly added receipts', async () => {
    const user = userEvent.setup()
    const gates = [deferred(), deferred(), deferred()]
    let inFlight = 0
    let maxInFlight = 0
    let call = 0
    mockParse.mockImplementation(async () => {
      const idx = call++
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      try {
        if (idx < 3) return await gates[idx].promise
        return { items: [{ name: 'Tea', unit_price: 3.0, quantity: 1 }] }
      } finally {
        inFlight -= 1
      }
    })

    await openNewBill()
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg'), photo('3.jpg')])
    await user.click(await screen.findByRole('radio', { name: /^One bill/i }))
    await user.click(screen.getByRole('button', { name: 'Scan 3 receipts' }))

    expect(await screen.findByText(/Reading receipt 1 of 3 with/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()

    await act(async () => {
      gates[0].resolve({ items: [{ name: 'Apples', unit_price: 2.0, quantity: 1 }] })
    })
    expect(await screen.findByText(/Reading receipt 2 of 3 with/i)).toBeInTheDocument()

    await act(async () => {
      gates[1].resolve({ items: [{ name: 'Bread', unit_price: 1.5, quantity: 1 }] })
    })
    expect(await screen.findByText(/Reading receipt 3 of 3 with/i)).toBeInTheDocument()

    await act(async () => {
      gates[2].resolve({ items: [{ name: 'Cheese', unit_price: 4.0, quantity: 1 }] })
    })

    expect(maxInFlight).toBe(1)
    expect(mockParse).toHaveBeenCalledTimes(3)
    expect(screen.queryByText('What are they?')).not.toBeInTheDocument()

    const h1 = await screen.findByRole('button', { name: 'View photo 1' })
    expect(h1).toHaveTextContent('Photo 1')
    expect(screen.getByRole('button', { name: 'View photo 2' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'View photo 3' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rename Apples' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rename Bread' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rename Cheese' })).toBeInTheDocument()

    // Clicking Photo 1 opens its photo.
    await user.click(h1)
    const viewer = await screen.findByRole('dialog')
    expect(within(viewer).getByRole('img')).toBeInTheDocument()
    await user.click(within(viewer).getByRole('button', { name: /Close/i }))

    // Adding a 4th receipt and scanning reads ONLY the new receipt.
    await user.click(screen.getByRole('button', { name: 'Add' }))
    const sheet = await screen.findByRole('dialog')
    await user.upload(within(sheet).getByLabelText('Receipt from gallery'), photo('4.jpg'))
    const scanNewBtn = await screen.findByRole('button', { name: /Scan (1 receipt|with)/i })
    await user.click(scanNewBtn)

    await waitFor(() => {
      expect(mockParse).toHaveBeenCalledTimes(4)
    })
    expect(await screen.findByRole('button', { name: 'Rename Tea' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rename Apples' })).toBeInTheDocument()
  })

  it('partial failure keeps other photos and typed items; Try again replaces only the failed photo', async () => {
    const user = userEvent.setup()
    let call = 0
    mockParse.mockImplementation(async () => {
      call += 1
      if (call === 1) return { items: [{ name: 'Milk', unit_price: 2.0, quantity: 1 }] }
      if (call === 2) throw new Error('Blurry photo')
      if (call === 3) return { items: [{ name: 'Pasta', unit_price: 1.5, quantity: 1 }] }
      return { items: [{ name: 'Recovered', unit_price: 3.5, quantity: 1 }] }
    })

    await openNewBill()
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg'), photo('3.jpg')])
    await user.click(await screen.findByRole('radio', { name: /^One bill/i }))
    await user.click(screen.getByRole('button', { name: 'Scan 3 receipts' }))

    expect(await screen.findByText(/Photo 2 couldn't be read/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rename Milk' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rename Pasta' })).toBeInTheDocument()

    // Add a manually typed item before retrying Photo 2.
    await user.type(screen.getByPlaceholderText('Item'), 'Napkins')
    await user.type(screen.getByPlaceholderText('Price'), '1.00')
    await user.click(screen.getByRole('button', { name: 'Add item' }))

    await user.click(screen.getByRole('button', { name: /Try again/i }))
    expect(await screen.findByRole('button', { name: 'Rename Recovered' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rename Milk' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rename Pasta' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rename Napkins' })).toBeInTheDocument()
  })

  it('when all receipts fail in One bill mode, offers the scan services again', async () => {
    const user = userEvent.setup()
    mockParse.mockRejectedValue(new Error('Could not read'))

    await openNewBill()
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg')])
    await user.click(await screen.findByRole('radio', { name: /^One bill/i }))
    await user.click(screen.getByRole('button', { name: 'Scan 2 receipts' }))

    expect(await screen.findByRole('radiogroup', { name: /Try again with|Read them with/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Scan 2 receipts' })).toBeInTheDocument()
  })
})

describe('NewBill: A bill for each mode (points 1, 3, 7–15)', () => {
  it('runs sequential background scans, hides Add, carries payer/split (not name/items), keeps pre-typed details on receipt 1, replaces on drop, and completes to All done', async () => {
    setComputer(true)
    const user = userEvent.setup()
    let inFlight = 0
    let maxInFlight = 0
    const scans = [deferred(), deferred(), deferred()]
    let idx = 0
    mockParse.mockImplementation(async () => {
      const i = idx++
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      try {
        return await scans[i].promise
      } finally {
        inFlight -= 1
      }
    })

    await openNewBill()
    // Pre-typed details go with receipt 1 only.
    await user.type(screen.getByLabelText('Bill name'), 'Coffee')

    const emptyDrop = screen.getByText(/Drop it here/).parentElement
    dropFiles(emptyDrop, [photo('1.jpg'), photo('2.jpg'), photo('3.jpg')])
    await screen.findByText('What are they?')
    await user.click(screen.getByRole('button', { name: 'Scan 3 receipts' }))

    // No Add button while stepping through a bill for each.
    expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Receipt 1, now' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Receipt 2' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Receipt 3' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument()

    // Resolve receipt 1 first, then receipt 2, then receipt 3.
    await act(async () => {
      scans[0].resolve({ items: [{ name: 'Latte', unit_price: 4.2, quantity: 2 }] })
    })
    expect(await screen.findByRole('button', { name: 'Save and next · €8.40' })).toBeInTheDocument()
    expect(screen.getByLabelText('Bill name')).toHaveValue('Coffee')

    // Change payer to Luca so it carries over to unopened receipts.
    await user.selectOptions(screen.getByLabelText('Paid by'), 'm2')

    // Dropping a file replaces receipt 1's photo instead of adding a 4th receipt.
    dropFiles(screen.getByRole('button', { name: 'Receipt 1, now' }), [photo('1-replaced.jpg')])
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /^Receipt 4/ })).not.toBeInTheDocument()
    })

    await act(async () => {
      scans[1].resolve({ items: [{ name: 'Sandwich', unit_price: 6.0, quantity: 1 }] })
    })
    await act(async () => {
      scans[2].resolve({ items: [{ name: 'Juice', unit_price: 3.0, quantity: 1 }] })
    })
    expect(maxInFlight).toBe(1)

    // Save receipt 1 → moves to receipt 2.
    await user.click(screen.getByRole('button', { name: 'Save and next · €8.40' }))
    expect(await screen.findByRole('button', { name: 'Receipt 1, Coffee, saved, €8.40' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Receipt 2, now' })).toBeInTheDocument()
    // Carried over payer, fresh name.
    expect(screen.getByLabelText('Paid by')).toHaveValue('m2')
    expect(screen.getByLabelText('Bill name')).toHaveValue('')

    // Jump to receipt 3, save receipt 3 → wraps around to receipt 2 (not yet saved or skipped).
    await user.click(screen.getByRole('button', { name: 'Receipt 3' }))
    expect(await screen.findByRole('button', { name: 'Receipt 3, now' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Bill name'), 'Bar')
    await user.click(screen.getByRole('button', { name: 'Save and next · €3.00' }))

    expect(await screen.findByRole('button', { name: 'Receipt 2, now' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save and finish · €6.00' })).toBeInTheDocument()

    // Skip receipt 2 → All done!
    await user.click(screen.getByRole('button', { name: 'Skip' }))
    expect(await screen.findByText('All done')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Add it now/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument()

    // Reopen skipped receipt 2 via "Add it now".
    await user.click(screen.getByRole('button', { name: /Add it now/i }))
    expect(await screen.findByRole('button', { name: 'Receipt 2, now' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Bill name'), 'Lunch')
    await user.click(screen.getByRole('button', { name: 'Save and finish · €6.00' }))
    expect(await screen.findByText('All done')).toBeInTheDocument()

    // Done leaves the page.
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(await screen.findByText(/^At \/groups\/g1/)).toBeInTheDocument()
  })

  it('guards half-typed items before switching receipts and marks failed scans as not read', async () => {
    const user = userEvent.setup()
    let call = 0
    mockParse.mockImplementation(async () => {
      call += 1
      if (call === 2) throw new Error('Unreadable')
      return { items: [{ name: 'Tea', unit_price: 2.0, quantity: 1 }] }
    })

    await openNewBill()
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg')])
    await user.click(screen.getByRole('button', { name: 'Scan 2 receipts' }))

    expect(await screen.findByRole('button', { name: 'Receipt 2, not read' })).toBeInTheDocument()

    await user.type(screen.getByPlaceholderText('Item'), 'Half typed')
    await user.click(screen.getByRole('button', { name: 'Receipt 2, not read' }))

    // Still on receipt 1 because of the half-typed item.
    expect(screen.getByRole('button', { name: 'Receipt 1, now' })).toBeInTheDocument()

    // Clearing allows switching.
    await user.clear(screen.getByPlaceholderText('Item'))
    await user.click(screen.getByRole('button', { name: 'Receipt 2, not read' }))
    expect(await screen.findByRole('button', { name: 'Receipt 2, now' })).toBeInTheDocument()
  })

  it('tapping a saved receipt opens BillView with pictures, Back to receipt N, and updates total on change; All done uses Back to your receipts', async () => {
    const user = userEvent.setup()
    const scan2 = deferred()
    let call = 0
    mockParse.mockImplementation(async () => {
      call += 1
      if (call === 1) return { items: [{ name: 'Bread', unit_price: 17.53, quantity: 1 }] }
      return scan2.promise
    })

    await openNewBill()
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg')])
    await user.click(screen.getByRole('button', { name: 'Scan 2 receipts' }))

    await screen.findByRole('button', { name: 'Save and next · €17.53' })
    await user.type(screen.getByLabelText('Bill name'), 'Groceries')
    await user.click(screen.getByRole('button', { name: 'Save and next · €17.53' }))

    const savedPic = await screen.findByRole('button', { name: 'Receipt 1, Groceries, saved, €17.53' })
    expect(screen.getByRole('button', { name: 'Receipt 2, now' })).toBeInTheDocument()

    // Open saved bill while receipt 2 is still scanning in the background.
    await user.click(savedPic)
    expect(await screen.findByRole('button', { name: 'Back to receipt 2' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Receipt 1, Groceries, saved, €17.53' })).toBeInTheDocument()

    // Receipt 2 finishes scanning while viewing receipt 1.
    await act(async () => {
      scan2.resolve({ items: [{ name: 'Coffee', unit_price: 5.0, quantity: 1 }] })
    })

    await user.click(screen.getByRole('button', { name: 'Back to receipt 2' }))
    expect(await screen.findByRole('button', { name: 'Receipt 2, now' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Bill name'), 'Cafe')
    expect(await screen.findByRole('button', { name: 'Save and finish · €5.00' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save and finish · €5.00' }))

    expect(await screen.findByText('All done')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Groceries/i }))
    expect(await screen.findByRole('button', { name: 'Back to your receipts' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back to your receipts' }))
    expect(await screen.findByText('All done')).toBeInTheDocument()
  })

  it('Cancel and Start over ask Stop here?; navigating away keeps the queue in memory; other address asks first', async () => {
    const user = userEvent.setup()
    const first = await openNewBill()
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg')])
    await user.click(await screen.findByRole('button', { name: 'Scan 2 receipts' }))
    await screen.findByRole('button', { name: 'Receipt 1, now' })

    // Cancel asks "Stop here?" with Stop / Keep going.
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Stop here?')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Keep going' }))
    expect(screen.getByRole('button', { name: 'Receipt 1, now' })).toBeInTheDocument()

    // Stop clears the queue and leaves.
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    const dialog2 = await screen.findByRole('dialog')
    await user.click(within(dialog2).getByRole('button', { name: 'Stop' }))
    expect(await screen.findByText(/^At \/groups\/g1/)).toBeInTheDocument()

    // Start a fresh queue, unmount (navigate away without cancelling), remount same address → restores with Start over.
    await user.click(screen.getByRole('button', { name: 'Return g1 new bill' }))
    await screen.findByLabelText('Category')
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('a.jpg'), photo('b.jpg')])
    await user.click(await screen.findByRole('button', { name: 'Scan 2 receipts' }))
    await screen.findByRole('button', { name: 'Receipt 1, now' })

    first.unmount()
    // Re-open g1 new bill in a fresh MemoryRouter to verify in-memory queue persistence.
    const r2 = render(<TestApp entries={['/groups/g1/bills/new']} />)
    expect(await screen.findByRole('button', { name: 'Start over' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Receipt 1, now' })).toBeInTheDocument()
    r2.unmount()

    // Starting a bill for each at another address (/groups/g2/bills/new) asks first.
    const r3 = render(<TestApp entries={['/groups/g2/bills/new']} />)
    await screen.findByLabelText('Category')
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('x.jpg'), photo('y.jpg')])
    await user.click(await screen.findByRole('button', { name: 'Scan 2 receipts' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    r3.unmount()
  })
})

describe('NewBill: multiple receipts edge cases', () => {
  it('failed save keeps the receipt current and retrying reuses the exact same bill id', async () => {
    const user = userEvent.setup()
    mockSave.mockResolvedValueOnce({ error: 'Network error' }).mockImplementationOnce(async (_sb, bill) => {
      recordBillInDb(bill)
      return { error: null }
    })

    await openNewBill()
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg')])
    await user.click(await screen.findByRole('button', { name: 'Scan 2 receipts' }))
    await screen.findByRole('button', { name: 'Save and next · €5.00' })
    await user.type(screen.getByLabelText('Bill name'), 'Retry me')
    await user.click(screen.getByRole('button', { name: 'Save and next · €5.00' }))

    expect(await screen.findByText(/Network error/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Receipt 1, now' })).toBeInTheDocument()
    expect(screen.getByLabelText('Bill name')).toHaveValue('Retry me')

    await user.click(screen.getByRole('button', { name: 'Save and next · €5.00' }))
    await screen.findByRole('button', { name: 'Receipt 2, now' })

    expect(mockSave).toHaveBeenCalledTimes(2)
    expect(mockSave.mock.calls[1][1].id).toBe(mockSave.mock.calls[0][1].id)
  })

  it('cannot skip a receipt while offline after a failed save', async () => {
    const user = userEvent.setup()
    mockSave.mockResolvedValueOnce({ error: 'Timed out' })

    const first = await openNewBill()
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg')])
    await user.click(await screen.findByRole('button', { name: 'Scan 2 receipts' }))
    await screen.findByRole('button', { name: 'Save and next · €5.00' })
    await user.type(screen.getByLabelText('Bill name'), 'Might be saved')
    await user.click(screen.getByRole('button', { name: 'Save and next · €5.00' }))
    await screen.findByText(/Timed out/i)

    online.value = false
    first.rerender(<TestApp entries={['/groups/g1/bills/new']} />)

    const skipBtn = screen.getByRole('button', { name: 'Skip' })
    if (!skipBtn.disabled) await user.click(skipBtn)
    expect(screen.getByRole('button', { name: 'Receipt 1, now' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Receipt 1, skipped' })).not.toBeInTheDocument()
  })

  it('leaving mid-save marks receipt saved when it finishes, and shows Saving… with Save/Skip disabled if returning early', async () => {
    const user = userEvent.setup()
    const saveGate = deferred()
    mockSave.mockImplementationOnce(async (_sb, bill) => {
      await saveGate.promise
      recordBillInDb(bill)
      return { error: null }
    })

    const { unmount } = await openNewBill()
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg')])
    await user.click(await screen.findByRole('button', { name: 'Scan 2 receipts' }))
    await screen.findByRole('button', { name: 'Save and next · €5.00' })
    await user.type(screen.getByLabelText('Bill name'), 'Mid save')
    await user.click(screen.getByRole('button', { name: 'Save and next · €5.00' }))

    // Leave mid-save.
    unmount()

    // Return before the save finishes.
    const early = render(<TestApp entries={['/groups/g1/bills/new']} />)
    expect(await screen.findByText(/Saving…/i)).toBeInTheDocument()
    const skipBtn = screen.getByRole('button', { name: 'Skip' })
    if (!skipBtn.disabled) await user.click(skipBtn)
    expect(screen.getByRole('button', { name: 'Receipt 1, now' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Receipt 1, skipped' })).not.toBeInTheDocument()

    // Finish the save while on the page.
    await act(async () => {
      saveGate.resolve()
    })
    expect(await screen.findByRole('button', { name: 'Receipt 1, Mid save, saved, €5.00' })).toBeInTheDocument()
    early.unmount()
  })

  it('pauses background scanning while offline, resumes online, and saves an offline draft with no page to open', async () => {
    const user = userEvent.setup()
    const scan1 = deferred()
    mockParse.mockImplementationOnce(() => scan1.promise)
    groupViewCache.set('g1', { group: GROUPS.g1, allMembers: MEMBERS.g1, categories: CATEGORIES.g1 })
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, [GROUPS.g1, GROUPS.g2])

    const { rerender } = await openNewBill()
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg')])
    await user.click(await screen.findByRole('button', { name: 'Scan 2 receipts' }))

    // Go offline before receipt 1 finishes so receipt 2 is still waiting.
    await waitFor(() => {
      expect(mockParse).toHaveBeenCalledTimes(1)
    })
    online.value = false
    rerender(<TestApp entries={['/groups/g1/bills/new']} />)
    await act(async () => {
      scan1.reject(new Error('Offline'))
    })

    // Receipt 2 must not start scanning while offline.
    expect(mockParse).toHaveBeenCalledTimes(1)

    // Save receipt 1 offline as a draft (one typed amount).
    await user.type(screen.getByLabelText('Bill name'), 'Offline snack')
    await user.type(screen.getByLabelText('Amount'), '2.00')
    await user.click(screen.getByRole('button', { name: /Save and next · €2\.00/i }))
    expect(mockEnqueue).toHaveBeenCalledTimes(1)
    const draftPic = await screen.findByRole('button', { name: /Receipt 1.*saved.*€2\.00/i })
    await user.click(draftPic)
    // Stays on the new bill page (no bill page yet for an offline draft).
    expect(screen.getByRole('button', { name: 'Receipt 2, now' })).toBeInTheDocument()

    // Coming back online resumes scanning receipt 2.
    online.value = true
    rerender(<TestApp entries={['/groups/g1/bills/new']} />)
    await waitFor(() => {
      expect(mockParse).toHaveBeenCalledTimes(2)
    })
  })

  it('Stop on one receipt offers scan services for that one while the rest carry on', async () => {
    const user = userEvent.setup()
    const scan1 = deferred()
    const scan2 = deferred()
    let call = 0
    mockParse.mockImplementation(() => (++call === 1 ? scan1.promise : scan2.promise))

    await openNewBill()
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg')])
    await user.click(await screen.findByRole('button', { name: 'Scan 2 receipts' }))

    await user.click(await screen.findByRole('button', { name: 'Stop' }))
    expect(await screen.findByText(/Read it with/i)).toBeInTheDocument()

    await act(async () => {
      scan2.resolve({ items: [{ name: 'Cake', unit_price: 4.5, quantity: 1 }] })
    })
    await waitFor(() => {
      expect(mockParse).toHaveBeenCalledTimes(2)
    })
  })

  it('clearQueue wipes an active queue so reopening shows a clean form', async () => {
    const user = userEvent.setup()
    const { unmount } = await openNewBill()
    await user.upload(screen.getByLabelText('Receipt from gallery'), [photo('1.jpg'), photo('2.jpg')])
    await user.click(await screen.findByRole('button', { name: 'Scan 2 receipts' }))
    await screen.findByRole('button', { name: 'Receipt 1, now' })
    unmount()

    clearQueue()
    render(<TestApp entries={['/groups/g1/bills/new']} />)
    await screen.findByLabelText('Category')
    expect(screen.queryByRole('button', { name: 'Start over' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Receipt 1, now' })).not.toBeInTheDocument()
  })
})
