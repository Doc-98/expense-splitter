import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Routes, Route, Link, useParams } from 'react-router-dom'
import GroupSplit from './GroupSplit'

const { groupViewMounts, billMounts } = vi.hoisted(() => ({
  groupViewMounts: { count: 0 },
  billMounts: { count: 0 },
}))
vi.mock('../lib/readablePhoto', () => ({}))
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
          <Link to="/groups/g1/bills/b1" data-bill-row="b1">
            open b1
          </Link>
          <Link to="/groups/g1/bills/b2" data-bill-row="b2">
            open b2
          </Link>
        </div>
        <nav>
          <Link to="/groups/g1/bills/b3">open b3</Link>
          <Link to="/groups/g1">close bill</Link>
        </nav>
      </>
    )
  },
}))

function BillStub() {
  const { groupId, billId } = useParams()
  useEffect(() => {
    billMounts.count++
  }, [])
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

let trips

beforeEach(() => {
  groupViewMounts.count = 0
  billMounts.count = 0
  trips = []
  document.startViewTransition = (update) => {
    const trip = { updated: update() }
    trip.finished = new Promise((resolve) => {
      trip.finish = resolve
    })
    trips.push(trip)
    return { ready: Promise.reject(new Error('skipped')), finished: trip.finished }
  }
})

afterEach(async () => {
  trips.forEach((t) => t.finish())
  await new Promise((resolve) => setTimeout(resolve))
  delete document.startViewTransition
  delete window.matchMedia
})

describe('GroupSplit wide-screen bill behaviour (black-box)', () => {
  it('opens a bill beside the list at >= 1024px and keeps the list mounted and scrolled', () => {
    createMatchMediaController(true)
    const { container } = renderAt('/groups/g1/bills/b1')

    expect(screen.getByTestId('group')).toHaveTextContent('group g1 · open b1')
    expect(screen.getByTestId('bill')).toHaveTextContent('bill b1 of g1')

    const panes = [...container.querySelectorAll('div, section, main, aside')].filter(
      (el) => el.contains(screen.getByTestId('group')) && !el.contains(screen.getByTestId('bill'))
    )
    const listPane = panes[0]
    if (listPane) listPane.scrollTop = 320

    fireEvent.click(screen.getByRole('link', { name: 'open b2' }), { button: 0, detail: 1 })
    expect(screen.getByTestId('bill')).toHaveTextContent('bill b2 of g1')
    expect(groupViewMounts.count).toBe(1)
    if (listPane) expect(listPane.scrollTop).toBe(320)
  })

  it('opens the new bill at the top even if the previous bill pane was scrolled down', () => {
    createMatchMediaController(true)
    const { container } = renderAt('/groups/g1/bills/b1')

    const billPane = [...container.querySelectorAll('div, section, main, aside')].find(
      (el) => el.contains(screen.getByTestId('bill')) && !el.contains(screen.getByTestId('group'))
    )
    if (billPane) billPane.scrollTop = 480

    fireEvent.click(screen.getByRole('link', { name: 'open b2' }), { button: 0, detail: 1 })
    expect(screen.getByTestId('bill')).toHaveTextContent('bill b2 of g1')
    if (billPane) expect(billPane.scrollTop).toBe(0)
  })

  it('does not start a view transition when tapping the already-open bill row', () => {
    createMatchMediaController(true)
    renderAt('/groups/g1/bills/b1')

    expect(trips).toHaveLength(0)
    fireEvent.click(screen.getByRole('link', { name: 'open b1' }), { button: 0, detail: 1 })
    expect(trips).toHaveLength(0)
  })
})
