import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useFileDrop, useIgnoreStrayDrops } from './fileDrop'

const file = (name, type) => new File(['x'], name, { type })
const holding = (...files) => ({ dataTransfer: { types: ['Files'], files } })
// jsdom's drag events lose relatedTarget; a mouse event of that name keeps it.
const leaveTo = (relatedTarget) => new MouseEvent('dragleave', { bubbles: true, relatedTarget })
const heldText = { dataTransfer: { types: ['text/plain'], files: [] } }

function Zone(props) {
  const { over, dropProps } = useFileDrop(props)
  return (
    <div data-testid="zone" {...dropProps}>
      <p>{over ? 'Drop it' : 'Waiting'}</p>
    </div>
  )
}

function setUp(disabled = false, room = undefined) {
  const onFiles = vi.fn()
  const onProblem = vi.fn()
  render(<Zone onFiles={onFiles} onProblem={onProblem} disabled={disabled} room={room} />)
  return { zone: screen.getByTestId('zone'), onFiles, onProblem }
}

describe('useFileDrop', () => {
  it('shows a held file until it leaves, not while it moves over things inside', () => {
    const { zone } = setUp()
    fireEvent.dragOver(zone, holding())
    expect(screen.getByText('Drop it')).toBeInTheDocument()
    fireEvent(zone, leaveTo(screen.getByText('Drop it')))
    expect(screen.getByText('Drop it')).toBeInTheDocument()
    fireEvent(zone, leaveTo(document.body))
    expect(screen.getByText('Waiting')).toBeInTheDocument()
  })

  it.each([
    ['a photo', 'r.jpg', 'image/jpeg'],
    ['a PDF', 'r.pdf', 'application/pdf'],
    ['a saved web page', 'r.html', 'text/html'],
    ['a photo the browser has no type for', 'r.HEIC', ''],
  ])('takes %s', (_what, name, type) => {
    const { zone, onFiles, onProblem } = setUp()
    const receipt = file(name, type)
    fireEvent.dragOver(zone, holding())
    fireEvent.drop(zone, holding(receipt))
    expect(onFiles).toHaveBeenCalledWith([receipt], null)
    expect(onProblem).toHaveBeenCalledWith(null)
    expect(screen.getByText('Waiting')).toBeInTheDocument()
  })

  it('says why it refuses a file it cannot read, or a folder', () => {
    const { zone, onFiles, onProblem } = setUp()
    fireEvent.drop(zone, holding(file('plan.docx', 'application/msword')))
    expect(onProblem).toHaveBeenLastCalledWith(expect.stringContaining('“plan.docx”'))
    fireEvent.drop(zone, holding(file('logo.svg', 'image/svg+xml')))
    expect(onProblem).toHaveBeenLastCalledWith(expect.stringContaining('“logo.svg”'))
    fireEvent.drop(zone, holding(file('Receipts', '')))
    expect(onProblem).toHaveBeenLastCalledWith(expect.stringContaining('“Receipts”'))
    expect(onFiles).not.toHaveBeenCalled()
  })

  it('refuses a folder even when its name looks like a receipt', () => {
    const { zone, onFiles, onProblem } = setUp()
    const drop = holding(file('2026.pdf', ''))
    drop.dataTransfer.items = [{ webkitGetAsEntry: () => ({ isDirectory: true }) }]
    fireEvent.drop(zone, drop)
    expect(onProblem).toHaveBeenLastCalledWith(expect.stringContaining('“2026.pdf”'))
    expect(onFiles).not.toHaveBeenCalled()
  })

  it('takes several, leaving out the ones it cannot read and folders among them', () => {
    const { zone, onFiles } = setUp()
    const [a, folder, b, plan] = [file('a.jpg', 'image/jpeg'), file('2026.pdf', ''), file('b.pdf', ''), file('plan.docx', '')]
    const drop = holding(a, folder, b, plan)
    drop.dataTransfer.items = [false, true, false, false].map((isDirectory) => ({
      kind: 'file',
      webkitGetAsEntry: () => ({ isDirectory }),
    }))
    fireEvent.drop(zone, drop)
    expect(onFiles).toHaveBeenCalledWith([a, b], expect.stringContaining('“2026.pdf” and “plan.docx”'))
  })

  it('takes only what there is room for, and nothing when full', () => {
    const [a, b] = [file('a.jpg', 'image/jpeg'), file('b.jpg', 'image/jpeg')]
    const { zone, onFiles } = setUp(false, 1)
    fireEvent.drop(zone, holding(a, b))
    expect(onFiles).toHaveBeenCalledWith([a], expect.stringContaining('1 was left out'))
    cleanup()
    const full = setUp(false, 0)
    fireEvent.drop(full.zone, holding(a))
    expect(full.onFiles).not.toHaveBeenCalled()
    expect(full.onProblem).toHaveBeenLastCalledWith(expect.stringContaining('1 was left out'))
  })

  it('ignores dragged text', () => {
    const { zone, onFiles } = setUp()
    fireEvent.dragOver(zone, heldText)
    expect(screen.getByText('Waiting')).toBeInTheDocument()
    fireEvent.drop(zone, heldText)
    expect(onFiles).not.toHaveBeenCalled()
  })

  it('does nothing while disabled', () => {
    const { zone, onFiles } = setUp(true)
    fireEvent.dragOver(zone, holding())
    expect(screen.getByText('Waiting')).toBeInTheDocument()
    fireEvent.drop(zone, holding(file('r.jpg', 'image/jpeg')))
    expect(onFiles).not.toHaveBeenCalled()
  })
})

describe('useIgnoreStrayDrops', () => {
  // fireEvent returns false when the browser's own handling was prevented.
  it('stops the browser opening a file dropped outside, but not other drags', () => {
    function Page() {
      useIgnoreStrayDrops()
      return (
        <>
          <p>Page</p>
          <Zone onFiles={() => {}} onProblem={() => {}} disabled />
        </>
      )
    }
    const { unmount } = render(<Page />)
    const receipt = file('r.jpg', 'image/jpeg')
    const page = screen.getByText('Page')
    expect(fireEvent.dragOver(page, holding())).toBe(false)
    expect(fireEvent.drop(page, holding(receipt))).toBe(false)
    expect(fireEvent.drop(screen.getByTestId('zone'), holding(receipt))).toBe(false)
    expect(fireEvent.drop(page, heldText)).toBe(true)
    unmount()
    expect(fireEvent.drop(document.body, holding(receipt))).toBe(true)
  })
})
