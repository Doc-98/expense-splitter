import { fireEvent, render, screen } from '@testing-library/react'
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

function setUp(disabled = false) {
  const onFile = vi.fn()
  const onProblem = vi.fn()
  render(<Zone onFile={onFile} onProblem={onProblem} disabled={disabled} />)
  return { zone: screen.getByTestId('zone'), onFile, onProblem }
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
    const { zone, onFile, onProblem } = setUp()
    const receipt = file(name, type)
    fireEvent.dragOver(zone, holding())
    fireEvent.drop(zone, holding(receipt))
    expect(onFile).toHaveBeenCalledWith(receipt)
    expect(onProblem).toHaveBeenCalledWith(null)
    expect(screen.getByText('Waiting')).toBeInTheDocument()
  })

  it('says why it refuses a file it cannot read, a folder, or several files', () => {
    const { zone, onFile, onProblem } = setUp()
    fireEvent.drop(zone, holding(file('plan.docx', 'application/msword')))
    expect(onProblem).toHaveBeenLastCalledWith(expect.stringContaining('“plan.docx”'))
    fireEvent.drop(zone, holding(file('logo.svg', 'image/svg+xml')))
    expect(onProblem).toHaveBeenLastCalledWith(expect.stringContaining('“logo.svg”'))
    fireEvent.drop(zone, holding(file('Receipts', '')))
    expect(onProblem).toHaveBeenLastCalledWith(expect.stringContaining('“Receipts”'))
    fireEvent.drop(zone, holding(file('a.jpg', 'image/jpeg'), file('b.jpg', 'image/jpeg')))
    expect(onProblem).toHaveBeenLastCalledWith('Drop one receipt at a time.')
    expect(onFile).not.toHaveBeenCalled()
  })

  it('refuses a folder even when its name looks like a receipt', () => {
    const { zone, onFile, onProblem } = setUp()
    const drop = holding(file('2026.pdf', ''))
    drop.dataTransfer.items = [{ webkitGetAsEntry: () => ({ isDirectory: true }) }]
    fireEvent.drop(zone, drop)
    expect(onProblem).toHaveBeenLastCalledWith(expect.stringContaining('“2026.pdf”'))
    expect(onFile).not.toHaveBeenCalled()
  })

  it('ignores dragged text', () => {
    const { zone, onFile } = setUp()
    fireEvent.dragOver(zone, heldText)
    expect(screen.getByText('Waiting')).toBeInTheDocument()
    fireEvent.drop(zone, heldText)
    expect(onFile).not.toHaveBeenCalled()
  })

  it('does nothing while disabled', () => {
    const { zone, onFile } = setUp(true)
    fireEvent.dragOver(zone, holding())
    expect(screen.getByText('Waiting')).toBeInTheDocument()
    fireEvent.drop(zone, holding(file('r.jpg', 'image/jpeg')))
    expect(onFile).not.toHaveBeenCalled()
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
          <Zone onFile={() => {}} onProblem={() => {}} disabled />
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
