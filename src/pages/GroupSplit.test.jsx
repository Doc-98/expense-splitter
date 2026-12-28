import { useEffect, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, Link, useParams } from 'react-router-dom'
import { clearQueue, settleReceipt, startQueue } from '../lib/receiptQueue'
import GroupSplit from './GroupSplit'

// Stand-ins for the two real pages: each shows the route params it sees
// (GroupView reads groupId from inside the layout route, so this also
// checks the params reach it there) and the props GroupSplit hands over.
// groupViewMounts/billMounts count mounts, so a test can tell "kept
// mounted" from "remounted"; the links outside the testid'd div are for
// the crash tests.
const { groupViewMounts, billMounts } = vi.hoisted(() => ({
  groupViewMounts: { count: 0 },
  billMounts: { count: 0 },
}))
vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('./GroupView', () => ({
  default: function GroupViewStub({ activeBillId = null, printable = true }) {
    const { groupId } = useParams()
    const [draftNote, setDraftNote] = useState('')
    useEffect(() => {
      groupViewMounts.count++
    }, [])
    return (
      <>
        <div data-testid="group">
          group {groupId} · open {String(activeBillId)} · {printable ? 'prints' : 'no print'}
          <input
            aria-label="Draft note"
            value={draftNote}
            onChange={(e) => setDraftNote(e.target.value)}
          />
          <Link to="/groups/g1/bills/b2">open b2</Link>
        </div>
        <nav>
          <Link to="/groups/g1/bills/crash">open crashing bill</Link>
          <Link to="/groups/g1/bills/b3">open b3</Link>
          <Link to="/groups/g1">close bill</Link>
        </nav>
      </>
    )
  },
}))

// Bill "crash" throws while rendering, like a bill page hitting a bug.
function BillStub() {
  const { groupId, billId } = useParams()
  useEffect(() => {
    billMounts.count++
  }, [])
  if (billId === 'crash') throw new Error('Simulated bill render crash')
  return (
    <div data-testid="bill">
      bill {billId} of {groupId}
    </div>
  )
}

function createMatchMediaController(initialWide) {
  let matches = initialWide
  const listeners = new Set()
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    get matches() {
      return matches && query === '(min-width: 1024px)'
    },
    addEventListener(event, cb) {
      if (event === 'change') listeners.add(cb)
    },
    removeEventListener(event, cb) {
      if (event === 'change') listeners.delete(cb)
    },
  }))
  return {
    setWide(nextWide) {
      matches = nextWide
      act(() => {
        for (const cb of listeners) cb({ matches: nextWide })
      })
    },
  }
}

function setWide(wide) {
  createMatchMediaController(wide)
}

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<GroupSplit />}>
          <Route path="/groups/:groupId" element={null} />
          <Route path="/groups/:groupId/bills/:billId" element={<BillStub />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
}

afterEach(() => {
  delete window.matchMedia
})

describe('GroupSplit on a phone', () => {
  it('shows only the group page on the group route', () => {
    setWide(false)
    renderAt('/groups/g1')
    expect(screen.getByTestId('group')).toHaveTextContent('group g1 · open null · prints')
    expect(screen.queryByTestId('bill')).not.toBeInTheDocument()
  })

  it('shows only the bill on a bill route', () => {
    setWide(false)
    renderAt('/groups/g1/bills/b1')
    expect(screen.getByTestId('bill')).toHaveTextContent('bill b1 of g1')
    expect(screen.queryByTestId('group')).not.toBeInTheDocument()
  })

  it('opens a bill at its top, however far down the list you were', () => {
    setWide(false)
    window.scrollTo = vi.fn()
    window.scrollY = 500
    renderAt('/groups/g1/bills/b1')
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0)
    window.scrollY = 0
  })

  it('falls back to the phone layout where matchMedia is missing', () => {
    renderAt('/groups/g1/bills/b1')
    expect(screen.queryByTestId('group')).not.toBeInTheDocument()
  })
})

describe('GroupSplit on a wide screen', () => {
  it('shows the list with an empty bill pane when no bill is open', () => {
    setWide(true)
    renderAt('/groups/g1')
    expect(screen.getByTestId('group')).toHaveTextContent('group g1 · open null · prints')
    expect(screen.getByText('No bill open')).toBeInTheDocument()
  })

  it('shows the list and the open bill side by side, leaving printing to the bill', () => {
    setWide(true)
    renderAt('/groups/g1/bills/b1')
    expect(screen.getByTestId('group')).toHaveTextContent('group g1 · open b1 · no print')
    expect(screen.getByTestId('bill')).toHaveTextContent('bill b1 of g1')
  })

  it('hides the corner buttons on a bill saved from receipts still being added', () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false })
    startQueue({ path: '/groups/g1/bills/new', userId: 'me', carry: {}, receipts: ['a', 'b'].map((id) => ({ id, file: new File([], id) })) })
    act(() => settleReceipt('a', 'saved', { id: 'b1', groupId: 'g1' }))
    setWide(true)
    const page = renderAt('/groups/g1/bills/b1')
    expect(screen.queryByRole('button', { name: /new bill/i })).toBeNull()
    page.unmount()
    clearQueue()
    renderAt('/groups/g1/bills/b1')
    expect(screen.getByRole('button', { name: /new bill/i })).toBeInTheDocument()
  })

  it('keeps the same group page mounted when another bill is opened', async () => {
    setWide(true)
    const user = userEvent.setup({ delay: null })
    renderAt('/groups/g1/bills/b1')
    const group = screen.getByTestId('group')
    await user.click(screen.getByText('open b2'))
    expect(screen.getByTestId('bill')).toHaveTextContent('bill b2 of g1')
    expect(screen.getByTestId('group')).toBe(group)
    expect(group).toHaveTextContent('open b2')
  })
})

describe('GroupSplit from one bill to another beside the list', () => {
  it('opens the next one at its top', () => {
    setWide(true)
    const { container } = render(
      <MemoryRouter initialEntries={['/groups/g1/bills/b1']}>
        <Link to="/groups/g1/bills/b2">Next</Link>
        <Routes>
          <Route element={<GroupSplit />}>
            <Route path="/groups/:groupId/bills/:billId" element={<BillStub />} />
          </Route>
        </Routes>
      </MemoryRouter>
    )
    const pane = container.querySelector('.group-split-detail')
    pane.scrollTop = 400
    fireEvent.click(screen.getByText('Next'))
    expect(screen.getByTestId('bill')).toHaveTextContent('bill b2 of g1')
    expect(pane.scrollTop).toBe(0)
  })
})

describe('GroupSplit crossing the 1024px breakpoint', () => {
  it('keeps GroupView mounted and preserves typed draft text across narrow, wide, and narrow', async () => {
    groupViewMounts.count = 0
    const media = createMatchMediaController(false)
    const user = userEvent.setup({ delay: null })
    renderAt('/groups/g1')
    const input = screen.getByLabelText('Draft note')
    await user.type(input, 'Unsaved offline note')
    expect(groupViewMounts.count).toBe(1)

    media.setWide(true)
    expect(screen.getByLabelText('Draft note')).toBe(input)
    expect(screen.getByLabelText('Draft note')).toHaveValue('Unsaved offline note')
    expect(screen.getByText('No bill open')).toBeInTheDocument()
    expect(groupViewMounts.count).toBe(1)

    media.setWide(false)
    expect(screen.getByLabelText('Draft note')).toBe(input)
    expect(screen.getByLabelText('Draft note')).toHaveValue('Unsaved offline note')
    expect(screen.queryByText('No bill open')).not.toBeInTheDocument()
    expect(groupViewMounts.count).toBe(1)
  })

  it('keeps the open bill mounted across narrow, wide, and narrow', () => {
    billMounts.count = 0
    const media = createMatchMediaController(false)
    renderAt('/groups/g1/bills/b1')
    const bill = screen.getByTestId('bill')
    expect(billMounts.count).toBe(1)

    media.setWide(true)
    expect(screen.getByTestId('bill')).toBe(bill)
    expect(screen.getByTestId('group')).toHaveTextContent('open b1')
    expect(billMounts.count).toBe(1)

    media.setWide(false)
    expect(screen.getByTestId('bill')).toBe(bill)
    expect(screen.queryByTestId('group')).not.toBeInTheDocument()
    expect(billMounts.count).toBe(1)
  })
})

describe('GroupSplit when an open bill crashes', () => {
  function crashTest(name, fn) {
    it(name, async () => {
      groupViewMounts.count = 0
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        await fn()
      } finally {
        errorSpy.mockRestore()
      }
    })
  }

  crashTest('keeps the bill list on a wide screen, with the error only in the bill pane', () => {
    setWide(true)
    renderAt('/groups/g1/bills/crash')
    expect(screen.getByTestId('group')).toHaveTextContent('open crash')
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong')
    expect(screen.queryByTestId('bill')).not.toBeInTheDocument()
  })

  crashTest('clears the error when another bill opens, without remounting the list', async () => {
    setWide(true)
    const user = userEvent.setup({ delay: null })
    renderAt('/groups/g1/bills/crash')
    expect(screen.getByRole('alert')).toBeInTheDocument()
    await user.click(screen.getByText('open b3'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByTestId('bill')).toHaveTextContent('bill b3 of g1')
    expect(groupViewMounts.count).toBe(1)
  })

  crashTest('recovers across healthy, crashing and healthy bills in a row', async () => {
    setWide(true)
    const user = userEvent.setup({ delay: null })
    renderAt('/groups/g1/bills/b1')
    await user.click(screen.getByText('open crashing bill'))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByTestId('group')).toBeInTheDocument()
    await user.click(screen.getByText('open b2'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByTestId('bill')).toHaveTextContent('bill b2 of g1')
    expect(groupViewMounts.count).toBe(1)
  })

  crashTest('clears the error when the bill is closed', async () => {
    setWide(true)
    const user = userEvent.setup({ delay: null })
    renderAt('/groups/g1/bills/crash')
    await user.click(screen.getByText('close bill'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('No bill open')).toBeInTheDocument()
  })

  crashTest('catches the crash on a phone too, inside GroupSplit itself', () => {
    setWide(false)
    renderAt('/groups/g1/bills/crash')
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong')
  })
})
