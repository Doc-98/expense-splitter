import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, Link, useParams } from 'react-router-dom'
import GroupSplit from './GroupSplit'

// Stand-ins for the two real pages: each shows the route params it sees
// (GroupView reads groupId from inside the layout route, so this also
// checks the params reach it there) and the props GroupSplit hands over.
// groupViewMounts counts mounts, so a test can tell "kept mounted" from
// "remounted"; the links outside the testid'd div are for the crash tests.
const { groupViewMounts } = vi.hoisted(() => ({ groupViewMounts: { count: 0 } }))
vi.mock('./GroupView', () => ({
  default: function GroupViewStub({ activeBillId = null, printable = true }) {
    const { groupId } = useParams()
    useEffect(() => {
      groupViewMounts.count++
    }, [])
    return (
      <>
        <div data-testid="group">
          group {groupId} · open {String(activeBillId)} · {printable ? 'prints' : 'no print'}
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
  if (billId === 'crash') throw new Error('Simulated bill render crash')
  return (
    <div data-testid="bill">
      bill {billId} of {groupId}
    </div>
  )
}

function setWide(wide) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: wide && query === '(min-width: 1024px)',
    addEventListener() {},
    removeEventListener() {},
  }))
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
