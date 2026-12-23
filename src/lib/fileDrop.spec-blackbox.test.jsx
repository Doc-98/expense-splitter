import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useFileDrop } from './fileDrop'

function DropHarness({ onFiles, onProblem, disabled = false, room }) {
  const { over, dropProps } = useFileDrop({ onFiles, onProblem, disabled, room })
  return (
    <div data-testid="drop" data-over={String(over)} {...dropProps}>
      Drop here
    </div>
  )
}

const file = (name, type) => new File(['x'], name, { type })
const dataTransfer = (files, { types = ['Files'], items } = {}) => ({
  types,
  files,
  dropEffect: 'none',
  ...(items ? { items } : {}),
})

describe('useFileDrop (black-box, multiple files)', () => {
  it('sets over on dragOver with Files and resets on dragLeave', () => {
    render(<DropHarness onFiles={vi.fn()} onProblem={vi.fn()} />)
    const target = screen.getByTestId('drop')
    expect(target).toHaveAttribute('data-over', 'false')

    fireEvent.dragOver(target, { dataTransfer: dataTransfer([]) })
    expect(target).toHaveAttribute('data-over', 'true')

    fireEvent.dragLeave(target, { relatedTarget: null })
    expect(target).toHaveAttribute('data-over', 'false')
  })

  it('passes multiple valid dropped files to onFiles with null problem', () => {
    const onFiles = vi.fn()
    const onProblem = vi.fn()
    const f1 = file('one.jpg', 'image/jpeg')
    const f2 = file('two.pdf', 'application/pdf')

    render(<DropHarness onFiles={onFiles} onProblem={onProblem} />)
    fireEvent.drop(screen.getByTestId('drop'), { dataTransfer: dataTransfer([f1, f2]) })

    expect(onFiles).toHaveBeenCalledTimes(1)
    expect(onFiles).toHaveBeenCalledWith([f1, f2], null)
    expect(onProblem).toHaveBeenCalledWith(null)
  })

  it('keeps valid files and passes a problem naming invalid ones on mixed drops', () => {
    const onFiles = vi.fn()
    const onProblem = vi.fn()
    const good1 = file('a.jpg', 'image/jpeg')
    const bad = file('notes.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    const good2 = file('b.pdf', 'application/pdf')

    render(<DropHarness onFiles={onFiles} onProblem={onProblem} />)
    fireEvent.drop(screen.getByTestId('drop'), { dataTransfer: dataTransfer([good1, bad, good2]) })

    expect(onFiles).toHaveBeenCalledTimes(1)
    const [sentFiles, sentProblem] = onFiles.mock.calls[0]
    expect(sentFiles).toEqual([good1, good2])
    expect(sentProblem).toContain('notes.docx')
  })

  it('does not call onFiles and reports names via onProblem when all dropped files are invalid', () => {
    const onFiles = vi.fn()
    const onProblem = vi.fn()
    const bad1 = file('logo.svg', 'image/svg+xml')
    const bad2 = file('notes.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')

    render(<DropHarness onFiles={onFiles} onProblem={onProblem} />)
    fireEvent.drop(screen.getByTestId('drop'), { dataTransfer: dataTransfer([bad1, bad2]) })

    expect(onFiles).not.toHaveBeenCalled()
    expect(onProblem).toHaveBeenCalledTimes(1)
    const msg = onProblem.mock.calls[0][0]
    expect(msg).toContain('logo.svg')
    expect(msg).toContain('notes.docx')
  })

  it('respects room limit on drop, capping files and passing a problem', () => {
    const onFiles = vi.fn()
    const onProblem = vi.fn()
    const files = [file('1.jpg', 'image/jpeg'), file('2.jpg', 'image/jpeg'), file('3.jpg', 'image/jpeg')]

    render(<DropHarness onFiles={onFiles} onProblem={onProblem} room={2} />)
    fireEvent.drop(screen.getByTestId('drop'), { dataTransfer: dataTransfer(files) })

    expect(onFiles).toHaveBeenCalledTimes(1)
    const [sentFiles, sentProblem] = onFiles.mock.calls[0]
    expect(sentFiles).toEqual(files.slice(0, 2))
    expect(typeof sentProblem).toBe('string')
    expect(sentProblem.length).toBeGreaterThan(0)
  })

  it('does not call onFiles and reports a problem when room is 0', () => {
    const onFiles = vi.fn()
    const onProblem = vi.fn()

    render(<DropHarness onFiles={onFiles} onProblem={onProblem} room={0} />)
    fireEvent.drop(screen.getByTestId('drop'), { dataTransfer: dataTransfer([file('1.jpg', 'image/jpeg')]) })

    expect(onFiles).not.toHaveBeenCalled()
    expect(onProblem).toHaveBeenCalledTimes(1)
    expect(typeof onProblem.mock.calls[0][0]).toBe('string')
    expect(onProblem.mock.calls[0][0].length).toBeGreaterThan(0)
  })

  it('ignores dragOver and drop when disabled', () => {
    const onFiles = vi.fn()
    const onProblem = vi.fn()

    render(<DropHarness onFiles={onFiles} onProblem={onProblem} disabled />)
    const target = screen.getByTestId('drop')

    fireEvent.dragOver(target, { dataTransfer: dataTransfer([]) })
    expect(target).toHaveAttribute('data-over', 'false')

    fireEvent.drop(target, { dataTransfer: dataTransfer([file('1.jpg', 'image/jpeg')]) })
    expect(onFiles).not.toHaveBeenCalled()
    expect(onProblem).not.toHaveBeenCalled()
  })

  it('ignores non-file drags', () => {
    const onFiles = vi.fn()
    const onProblem = vi.fn()

    render(<DropHarness onFiles={onFiles} onProblem={onProblem} />)
    const target = screen.getByTestId('drop')

    fireEvent.dragOver(target, { dataTransfer: dataTransfer([], { types: ['text/plain'] }) })
    expect(target).toHaveAttribute('data-over', 'false')

    fireEvent.drop(target, { dataTransfer: dataTransfer([file('1.jpg', 'image/jpeg')], { types: ['text/plain'] }) })
    expect(onFiles).not.toHaveBeenCalled()
    expect(onProblem).not.toHaveBeenCalled()
  })

  it('rejects a dropped directory even if its name ends in .pdf', () => {
    const onFiles = vi.fn()
    const onProblem = vi.fn()
    const folder = new File([], '2026.pdf', { type: '' })

    render(<DropHarness onFiles={onFiles} onProblem={onProblem} />)
    fireEvent.drop(screen.getByTestId('drop'), {
      dataTransfer: dataTransfer([folder], {
        items: [{ kind: 'file', webkitGetAsEntry: () => ({ isDirectory: true }) }],
      }),
    })

    expect(onFiles).not.toHaveBeenCalled()
    expect(onProblem).toHaveBeenCalledTimes(1)
    expect(onProblem.mock.calls[0][0]).toContain('2026.pdf')
  })
})
