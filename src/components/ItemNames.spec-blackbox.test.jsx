import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setReceiptSettings } from '../lib/receiptSettings'

const { mockSuggestNames, mockNamingServiceName } = vi.hoisted(() => ({
  mockSuggestNames: vi.fn(),
  mockNamingServiceName: vi.fn(() => null),
}))

vi.mock('../lib/receipt-parsing/suggestNames', () => ({
  namingServiceName: mockNamingServiceName,
  suggestNames: mockSuggestNames,
}))

import ItemNames from './ItemNames'

const suggestedItem = (id, name, printed_name, extra = {}) => ({
  id,
  name,
  printed_name,
  name_suggested: true,
  ...extra,
})

const plainItem = (id, name, printed_name, extra = {}) => ({
  id,
  name,
  printed_name,
  name_suggested: false,
  ...extra,
})

beforeEach(() => {
  localStorage.clear()
  mockSuggestNames.mockReset()
  mockNamingServiceName.mockReset().mockReturnValue(null)
})

afterEach(() => {
  localStorage.clear()
})

describe('ItemNames — checking suggested names (brief 22)', () => {
  it('shows nothing when there are no suggested names and offer is false', () => {
    const { container } = render(
      <ItemNames
        items={[plainItem('1', 'Milk', 'LATTE')]}
        offer={false}
        onKeep={vi.fn()}
        onPrinted={vi.fn()}
        onSuggest={vi.fn()}
      />
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('shows "1 name suggested" with Check and a single-item sheet with Close', async () => {
    const user = userEvent.setup()
    const item = suggestedItem('1', 'Pomodori ciliegini', 'POMOD. CILIEG.')
    const onKeep = vi.fn()
    const onPrinted = vi.fn()
    render(
      <ItemNames
        items={[item]}
        offer={false}
        onKeep={onKeep}
        onPrinted={onPrinted}
        onSuggest={vi.fn()}
      />
    )

    expect(screen.getByText('1 name suggested')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Check' }))
    const sheet = screen.getByRole('dialog', { name: 'Check the names' })
    expect(within(sheet).getByText('POMOD. CILIEG.')).toBeInTheDocument()
    expect(within(sheet).getByText('Pomodori ciliegini')).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Use printed: POMOD. CILIEG.' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Keep name: Pomodori ciliegini' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Close' })).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: 'Use all printed' })).toBeNull()
    expect(within(sheet).queryByRole('button', { name: 'Keep all' })).toBeNull()

    await user.click(within(sheet).getByRole('button', { name: 'Keep name: Pomodori ciliegini' }))
    expect(onKeep).toHaveBeenCalledWith([item])
    expect(onPrinted).not.toHaveBeenCalled()
  })

  it('shows "3 names suggested", bulk buttons when > 1, and lets one be decided without the others', async () => {
    const user = userEvent.setup()
    const items = [
      suggestedItem('1', 'Pomodori ciliegini', 'POMOD. CILIEG.'),
      suggestedItem('2', 'Latte intero', 'LAT. INT.'),
      suggestedItem('3', 'Olio extra vergine', 'OLIO EVO'),
    ]
    const onKeep = vi.fn()
    const onPrinted = vi.fn()
    render(<ItemNames items={items} offer={false} onKeep={onKeep} onPrinted={onPrinted} onSuggest={vi.fn()} />)

    expect(screen.getByText('3 names suggested')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Check' }))
    const sheet = screen.getByRole('dialog', { name: 'Check the names' })
    expect(within(sheet).getByRole('button', { name: 'Use all printed' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Keep all' })).toBeInTheDocument()

    await user.click(within(sheet).getByRole('button', { name: 'Use printed: LAT. INT.' }))
    expect(onPrinted).toHaveBeenCalledWith([items[1]])
    expect(onKeep).not.toHaveBeenCalled()

    await user.click(within(sheet).getByRole('button', { name: 'Keep all' }))
    expect(onKeep).toHaveBeenCalledWith(items)
  })

  it('closes the sheet after the last item is decided', async () => {
    const user = userEvent.setup()
    const item = suggestedItem('1', 'Latte intero', 'LAT. INT.')
    const { rerender } = render(
      <ItemNames items={[item]} offer={false} onKeep={vi.fn()} onPrinted={vi.fn()} onSuggest={vi.fn()} />
    )
    await user.click(screen.getByRole('button', { name: 'Check' }))
    expect(screen.getByRole('dialog', { name: 'Check the names' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Use printed: LAT. INT.' }))
    rerender(
      <ItemNames
        items={[{ ...item, name: 'LAT. INT.', name_suggested: false }]}
        offer={false}
        onKeep={vi.fn()}
        onPrinted={vi.fn()}
        onSuggest={vi.fn()}
      />
    )
    expect(screen.queryByRole('dialog', { name: 'Check the names' })).toBeNull()
  })

  it('closes on Escape without deciding anything', async () => {
    const user = userEvent.setup()
    const onKeep = vi.fn()
    const onPrinted = vi.fn()
    render(
      <ItemNames
        items={[suggestedItem('1', 'Latte intero', 'LAT. INT.')]}
        offer={false}
        onKeep={onKeep}
        onPrinted={onPrinted}
        onSuggest={vi.fn()}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Check' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Check the names' })).toBeNull()
    expect(onKeep).not.toHaveBeenCalled()
    expect(onPrinted).not.toHaveBeenCalled()
  })

  it('disables buttons when disabled is true', async () => {
    mockNamingServiceName.mockReturnValue('Google Gemini')
    render(
      <ItemNames
        items={[
          suggestedItem('1', 'Latte intero', 'LAT. INT.'),
          plainItem('2', 'Pomod. cilieg.', 'POMOD. CILIEG.'),
        ]}
        offer={true}
        disabled={true}
        onKeep={vi.fn()}
        onPrinted={vi.fn()}
        onSuggest={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Check' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Make names readable' })).toBeDisabled()
  })
})

describe('ItemNames — Make names readable (brief 25–27)', () => {
  it('shows Make names readable only when offer is true and an AI service is set up', () => {
    setReceiptSettings({ geminiApiKey: 'key' })
    mockNamingServiceName.mockReturnValue('Google Gemini')

    const { rerender } = render(
      <ItemNames
        items={[plainItem('1', 'Pomod. cilieg.', 'POMOD. CILIEG.')]}
        offer={true}
        onKeep={vi.fn()}
        onPrinted={vi.fn()}
        onSuggest={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Make names readable' })).toBeInTheDocument()
    expect(screen.getByText('Sends only the item names to Google Gemini.')).toBeInTheDocument()

    // Hidden when offer is false
    rerender(
      <ItemNames
        items={[plainItem('1', 'Pomod. cilieg.', 'POMOD. CILIEG.')]}
        offer={false}
        onKeep={vi.fn()}
        onPrinted={vi.fn()}
        onSuggest={vi.fn()}
      />
    )
    expect(screen.queryByRole('button', { name: 'Make names readable' })).toBeNull()

    // Hidden when no AI service is configured
    mockNamingServiceName.mockReturnValue(null)
    rerender(
      <ItemNames
        items={[plainItem('1', 'Pomod. cilieg.', 'POMOD. CILIEG.')]}
        offer={true}
        onKeep={vi.fn()}
        onPrinted={vi.fn()}
        onSuggest={vi.fn()}
      />
    )
    expect(screen.queryByRole('button', { name: 'Make names readable' })).toBeNull()
  })

  it('shows "Finding clearer names…" while waiting, sends only printed names, and calls onSuggest', async () => {
    let resolveSuggest
    mockNamingServiceName.mockReturnValue('Google Gemini')
    mockSuggestNames.mockImplementationOnce(() => new Promise((resolve) => (resolveSuggest = resolve)))
    const onSuggest = vi.fn()
    const user = userEvent.setup()
    const itemA = plainItem('1', 'Pomod. cilieg.', 'POMOD. CILIEG.')
    const itemB = plainItem('2', 'Typed', null)
    render(
      <ItemNames
        items={[itemA, itemB]}
        offer={true}
        onKeep={vi.fn()}
        onPrinted={vi.fn()}
        onSuggest={onSuggest}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Make names readable' }))
    expect(screen.getByText('Finding clearer names…')).toBeInTheDocument()
    expect(mockSuggestNames).toHaveBeenCalledWith(['POMOD. CILIEG.'])

    resolveSuggest(['Pomodori ciliegini'])
    await waitFor(() => expect(onSuggest).toHaveBeenCalledWith([{ item: itemA, name: 'Pomodori ciliegini' }]))
    // Already asked about -> not offered again
    expect(screen.queryByRole('button', { name: 'Make names readable' })).toBeNull()
  })

  it('shows the service error message and lets the user try again', async () => {
    mockNamingServiceName.mockReturnValue('Google Gemini')
    mockSuggestNames
      .mockRejectedValueOnce(new Error('Quota exceeded'))
      .mockResolvedValueOnce(['Pomodori ciliegini'])
    const onSuggest = vi.fn()
    const user = userEvent.setup()
    const item = plainItem('1', 'Pomod. cilieg.', 'POMOD. CILIEG.')
    render(
      <ItemNames
        items={[item]}
        offer={true}
        onKeep={vi.fn()}
        onPrinted={vi.fn()}
        onSuggest={onSuggest}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Make names readable' }))
    expect(await screen.findByText(/Quota exceeded/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Make names readable' }))
    await waitFor(() => expect(onSuggest).toHaveBeenCalledWith([{ item, name: 'Pomodori ciliegini' }]))
  })
})
