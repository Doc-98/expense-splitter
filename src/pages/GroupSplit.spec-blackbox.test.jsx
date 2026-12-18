import { useEffect } from 'react'
import { MemoryRouter, Link, Route, Routes, useParams } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupSplit from './GroupSplit'

const { onGroupViewMount } = vi.hoisted(() => ({
  onGroupViewMount: vi.fn(),
}))

vi.mock('./GroupView', () => ({
  default: function MockGroupView({ activeBillId, printable }) {
    useEffect(() => {
      onGroupViewMount()
    }, [])

    return (
      <aside data-testid="group-view-pane" data-active-bill={activeBillId ?? ''} data-printable={String(printable)}>
        <h2>Bill list pane</h2>
        <Link to="/groups/group-1/bills/bill-bad">Open crashing bill</Link>
        <Link to="/groups/group-1/bills/bill-good">Open healthy bill</Link>
        <Link to="/groups/group-1/bills/bill-good-2">Open second healthy bill</Link>
        <Link to="/groups/group-1">Close bill</Link>
      </aside>
    )
  },
}))

function installMatchMedia(viewportWidth) {
  window.matchMedia = vi.fn().mockImplementation((query) => {
    const minMatch = query.match(/min-width:\s*(\d+)px/i)
    const maxMatch = query.match(/max-width:\s*(\d+)px/i)
    let matches = false
    if (minMatch) matches = viewportWidth >= Number(minMatch[1])
    else if (maxMatch) matches = viewportWidth <= Number(maxMatch[1])
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }
  })
}

function MockBillOutlet() {
  const { billId } = useParams()
  if (billId === 'bill-bad') {
    throw new Error('Simulated BillView render crash')
  }
  return <div data-testid="bill-detail-pane">Loaded bill: {billId}</div>
}

function renderSplitAt(initialPath) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/groups/:groupId" element={<GroupSplit />}>
          <Route path="bills/:billId" element={<MockBillOutlet />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  onGroupViewMount.mockReset()
  installMatchMedia(1280)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('GroupSplit — detail pane ErrorBoundary isolation (wide viewport)', () => {
  it('keeps the left bill-list pane mounted and visible when the detail route throws', () => {
    renderSplitAt('/groups/group-1/bills/bill-bad')

    expect(screen.getByTestId('group-view-pane')).toBeInTheDocument()
    expect(screen.getByText('Bill list pane')).toBeInTheDocument()
    expect(screen.getByTestId('group-view-pane')).toHaveAttribute('data-active-bill', 'bill-bad')

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Something went wrong')
    expect(screen.queryByTestId('bill-detail-pane')).not.toBeInTheDocument()
  })

  it('resets the detail ErrorBoundary when activeBillId changes without remounting the left pane', async () => {
    const user = userEvent.setup()
    renderSplitAt('/groups/group-1/bills/bill-bad')

    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(onGroupViewMount).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('link', { name: 'Open healthy bill' }))

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByTestId('bill-detail-pane')).toHaveTextContent('Loaded bill: bill-good')
    expect(screen.getByTestId('group-view-pane')).toHaveAttribute('data-active-bill', 'bill-good')
    expect(onGroupViewMount).toHaveBeenCalledTimes(1)
  })

  it('isolates crashes across healthy -> crashing -> healthy navigation cycles', async () => {
    const user = userEvent.setup()
    renderSplitAt('/groups/group-1/bills/bill-good')

    expect(screen.getByTestId('bill-detail-pane')).toHaveTextContent('Loaded bill: bill-good')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await user.click(screen.getByRole('link', { name: 'Open crashing bill' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong')
    expect(screen.getByTestId('group-view-pane')).toBeInTheDocument()

    await user.click(screen.getByRole('link', { name: 'Open second healthy bill' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByTestId('bill-detail-pane')).toHaveTextContent('Loaded bill: bill-good-2')
    expect(onGroupViewMount).toHaveBeenCalledTimes(1)
  })

  it('clears the error fallback when navigating from a crashed bill back to the group root', async () => {
    const user = userEvent.setup()
    renderSplitAt('/groups/group-1/bills/bill-bad')

    expect(screen.getByRole('alert')).toBeInTheDocument()

    await user.click(screen.getByRole('link', { name: 'Close bill' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByTestId('group-view-pane')).toBeInTheDocument()
  })
})

describe('GroupSplit — detail pane ErrorBoundary on narrow viewport', () => {
  it('catches a detail render crash on narrow screens instead of throwing out of the tree', () => {
    installMatchMedia(375)
    renderSplitAt('/groups/group-1/bills/bill-bad')

    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong')
  })
})
