import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useFileDrop, useIgnoreStrayDrops } from './fileDrop'

afterEach(() => {
  cleanup()
})

function DropZone({ onFile, onProblem, disabled = false }) {
  const { over, dropProps } = useFileDrop({ onFile, onProblem, disabled })
  return (
    <div data-testid="zone" data-over={String(over)} {...dropProps}>
      Drop here
    </div>
  )
}

function StrayGuard() {
  useIgnoreStrayDrops()
  return <div>Guarded</div>
}

function dataTransferFor(files, types = ['Files']) {
  return { dataTransfer: { types, files } }
}

describe('useFileDrop (black-box)', () => {
  it('sets over while a file drags over, resets on dragleave, and accepts a valid file on drop', () => {
    const onFile = vi.fn()
    const onProblem = vi.fn()
    render(<DropZone onFile={onFile} onProblem={onProblem} />)
    const zone = screen.getByTestId('zone')
    const file = new File(['img'], 'receipt.jpg', { type: 'image/jpeg' })

    fireEvent.dragEnter(zone, dataTransferFor([file]))
    const dragOver = new Event('dragover', { bubbles: true, cancelable: true })
    Object.defineProperty(dragOver, 'dataTransfer', { value: { types: ['Files'], files: [file] } })
    fireEvent(zone, dragOver)
    expect(dragOver.defaultPrevented).toBe(true)
    expect(zone).toHaveAttribute('data-over', 'true')

    const leave = new MouseEvent('dragleave', { bubbles: true, relatedTarget: document.body })
    fireEvent(zone, leave)
    expect(zone).toHaveAttribute('data-over', 'false')

    fireEvent.dragOver(zone, dataTransferFor([file]))
    expect(zone).toHaveAttribute('data-over', 'true')
    fireEvent.drop(zone, dataTransferFor([file]))

    expect(zone).toHaveAttribute('data-over', 'false')
    expect(onFile).toHaveBeenCalledWith(file)
    expect(onProblem).toHaveBeenCalledWith(null)
  })

  it('rejects wrong files (.docx, .svg, folder) with a message naming the file', () => {
    const badFiles = [
      new File(['doc'], 'notes.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
      new File(['<svg/>'], 'icon.svg', { type: 'image/svg+xml' }),
      new File([], 'Receipts', { type: '' }),
    ]

    for (const file of badFiles) {
      const onFile = vi.fn()
      const onProblem = vi.fn()
      const view = render(<DropZone onFile={onFile} onProblem={onProblem} />)
      const zone = screen.getByTestId('zone')

      fireEvent.drop(zone, dataTransferFor([file]))
      expect(zone).toHaveAttribute('data-over', 'false')
      expect(onFile).not.toHaveBeenCalled()
      expect(onProblem).toHaveBeenCalledTimes(1)
      expect(onProblem.mock.calls[0][0]).toContain(file.name)
      view.unmount()
    }
  })

  it('rejects multiple dropped files with "Drop one receipt at a time."', () => {
    const onFile = vi.fn()
    const onProblem = vi.fn()
    render(<DropZone onFile={onFile} onProblem={onProblem} />)
    const zone = screen.getByTestId('zone')
    const f1 = new File(['a'], 'a.jpg', { type: 'image/jpeg' })
    const f2 = new File(['b'], 'b.jpg', { type: 'image/jpeg' })

    fireEvent.drop(zone, dataTransferFor([f1, f2]))
    expect(onFile).not.toHaveBeenCalled()
    expect(onProblem).toHaveBeenCalledWith('Drop one receipt at a time.')
  })

  it.each(['photo.heic', 'receipt.pdf', 'receipt.html'])('accepts empty-type %s on drop', (name) => {
    const onFile = vi.fn()
    const onProblem = vi.fn()
    render(<DropZone onFile={onFile} onProblem={onProblem} />)
    const zone = screen.getByTestId('zone')
    const file = new File(['data'], name, { type: '' })

    fireEvent.drop(zone, dataTransferFor([file]))
    expect(onFile).toHaveBeenCalledWith(file)
    expect(onProblem).toHaveBeenCalledWith(null)
  })

  it('ignores drops when disabled or when dragging plain text', () => {
    const onFile = vi.fn()
    const onProblem = vi.fn()
    const view = render(<DropZone onFile={onFile} onProblem={onProblem} disabled />)
    const zone = screen.getByTestId('zone')
    const file = new File(['img'], 'receipt.jpg', { type: 'image/jpeg' })

    fireEvent.dragEnter(zone, dataTransferFor([file]))
    expect(zone).toHaveAttribute('data-over', 'false')
    fireEvent.drop(zone, dataTransferFor([file]))
    expect(onFile).not.toHaveBeenCalled()
    expect(onProblem).not.toHaveBeenCalled()
    view.unmount()

    render(<DropZone onFile={onFile} onProblem={onProblem} />)
    const activeZone = screen.getByTestId('zone')
    fireEvent.dragEnter(activeZone, dataTransferFor([], ['text/plain']))
    expect(activeZone).toHaveAttribute('data-over', 'false')
    fireEvent.drop(activeZone, dataTransferFor([], ['text/plain']))
    expect(onFile).not.toHaveBeenCalled()
    expect(onProblem).not.toHaveBeenCalled()
  })
})

describe('useIgnoreStrayDrops (black-box)', () => {
  it('prevents browser default handling for stray file dragover and drop while mounted, and cleans up on unmount', () => {
    const { unmount } = render(<StrayGuard />)

    const overEvent = new Event('dragover', { bubbles: true, cancelable: true })
    Object.defineProperty(overEvent, 'dataTransfer', { value: { types: ['Files'], files: [] } })
    window.dispatchEvent(overEvent)
    expect(overEvent.defaultPrevented).toBe(true)

    const dropEvent = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { types: ['Files'], files: [] } })
    window.dispatchEvent(dropEvent)
    expect(dropEvent.defaultPrevented).toBe(true)

    unmount()

    const afterOver = new Event('dragover', { bubbles: true, cancelable: true })
    Object.defineProperty(afterOver, 'dataTransfer', { value: { types: ['Files'], files: [] } })
    window.dispatchEvent(afterOver)
    expect(afterOver.defaultPrevented).toBe(false)
  })
})
