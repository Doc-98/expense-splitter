import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ItemSheet from './ItemSheet'
import { CurrencyProvider } from '../context/CurrencyProvider'

const PEOPLE = [
  { id: 'you', name: 'You', active: true, avatarIcon: 'smile' },
  { id: 'marta', name: 'Marta', active: true, avatarIcon: 'star' },
  { id: 'luca', name: 'Luca', active: true, avatarIcon: 'heart' },
]
const CATEGORIES = [
  { id: 'c1', name: 'Groceries', color: '#534195' },
  { id: 'c2', name: 'Drinks', color: '#2b6cb0' },
]
const nameOf = (id) => PEOPLE.find((p) => p.id === id)?.name ?? id

function renderSheet(over = {}) {
  const props = {
    item: null,
    people: PEOPLE,
    startWith: ['you', 'marta', 'luca'],
    myId: 'you',
    nameOf,
    categories: CATEGORIES,
    billCategoryId: null,
    onSave: vi.fn(),
    onRemove: vi.fn(),
    onClose: vi.fn(),
    ...over,
  }
  render(
    <CurrencyProvider>
      <ItemSheet {...props} />
    </CurrencyProvider>
  )
  return { props, user: userEvent.setup({ delay: null }) }
}

beforeEach(() => {
  window.matchMedia = (query) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })
})

describe('an item in its sheet', () => {
  it('renders New item drawer with required controls and keeps submit disabled until complete', async () => {
    const { user, props } = renderSheet()
    expect(screen.getByRole('heading', { name: 'New item' })).toBeInTheDocument()

    const itemInput = screen.getByLabelText('Item')
    const priceInput = screen.getByLabelText('Price')
    const qtyInput = screen.getByLabelText('Quantity')
    const saveBtn = screen.getByRole('button', { name: /^Add( ·|$)/ })

    expect(saveBtn).toBeDisabled()
    await user.type(itemInput, 'Milk')
    expect(saveBtn).toBeDisabled()

    await user.type(priceInput, 'abc')
    expect(saveBtn).toBeDisabled()

    await user.clear(priceInput)
    await user.type(priceInput, '1.29')
    expect(saveBtn).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'One more' }))
    expect(qtyInput).toHaveValue('2')
    await user.click(screen.getByRole('button', { name: 'One fewer' }))
    expect(qtyInput).toHaveValue('1')
    await user.click(screen.getByRole('button', { name: 'One more' }))

    // Taking everyone off disables adding.
    await user.click(screen.getByRole('button', { name: 'Just me' }))
    await user.click(screen.getByRole('button', { name: /You/ }))
    expect(saveBtn).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Everyone' }))
    expect(saveBtn).toBeEnabled()

    await user.click(saveBtn)
    expect(props.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Milk',
        unit_price: 1.29,
        quantity: 2,
        total_price: 2.58,
        buyerIds: ['you', 'marta', 'luca'],
      })
    )
  })

  it('rejects quantity <= 0 when entered manually', async () => {
    const { user } = renderSheet()
    await user.type(screen.getByLabelText('Item'), 'Bread')
    await user.type(screen.getByLabelText('Price'), '2.50')
    const qtyInput = screen.getByLabelText('Quantity')
    await user.clear(qtyInput)
    await user.type(qtyInput, '0')
    const saveBtn = screen.getByRole('button', { name: /^Add( ·|$)/ })
    expect(saveBtn).toBeDisabled()
  })

  it('Add another saves the item, clears name/price/quantity, and keeps people and category', async () => {
    const { user, props } = renderSheet({ billCategoryId: 'c1' })
    await user.type(screen.getByLabelText('Item'), 'Juice')
    await user.type(screen.getByLabelText('Price'), '3.00')
    await user.click(screen.getByRole('button', { name: 'One more' }))
    await user.click(screen.getByRole('button', { name: 'Just me' }))

    await user.click(screen.getByRole('button', { name: 'Add another' }))
    expect(props.onSave).toHaveBeenCalledTimes(1)
    expect(props.onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: 'Juice',
        unit_price: 3,
        quantity: 2,
        total_price: 6,
        buyerIds: ['you'],
      })
    )

    expect(screen.getByLabelText('Item')).toHaveValue('')
    expect(screen.getByLabelText('Price')).toHaveValue('')
    expect(screen.getByLabelText('Quantity')).toHaveValue('1')

    await user.type(screen.getByLabelText('Item'), 'Water')
    await user.type(screen.getByLabelText('Price'), '1.50')
    await user.click(screen.getByRole('button', { name: 'Add another' }))
    expect(props.onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: 'Water',
        buyerIds: ['you'],
        category_id: props.onSave.mock.calls[0][0].category_id,
      })
    )
  })

  it('Edit item preserves 3-for-€1.00 total when price and quantity are untouched', async () => {
    const existing = {
      id: 'it-1',
      name: 'Apples',
      unit_price: 0.33,
      quantity: 3,
      total_price: 1,
      category_id: 'c1',
      item_shares: [
        { member_id: 'you', shares: 1 },
        { member_id: 'marta', shares: 1 },
      ],
    }
    const { user, props } = renderSheet({ item: existing })
    expect(screen.getByRole('heading', { name: 'Edit item' })).toBeInTheDocument()

    const nameInput = screen.getByLabelText('Item')
    await user.clear(nameInput)
    await user.type(nameInput, 'Green apples')
    await user.click(screen.getByRole('button', { name: /^(Save|Done)/i }))

    const saved = props.onSave.mock.calls[0][0]
    expect(saved.name).toBe('Green apples')
    expect(saved.total_price).toBeUndefined()
    expect(saved.unit_price).toBeUndefined()
    expect(saved.quantity).toBeUndefined()
  })

  it('Edit item preserves uneven imported shares when people are untouched', async () => {
    const existing = {
      id: 'it-2',
      name: 'Wine',
      unit_price: 15,
      quantity: 1,
      total_price: 15,
      category_id: 'c2',
      item_shares: [
        { member_id: 'you', shares: 2 },
        { member_id: 'marta', shares: 1 },
      ],
    }
    const { user, props } = renderSheet({ item: existing })

    const nameInput = screen.getByLabelText('Item')
    await user.clear(nameInput)
    await user.type(nameInput, 'Red wine')
    await user.click(screen.getByRole('button', { name: /^(Save|Done)/i }))

    const saved = props.onSave.mock.calls[0][0]
    expect(saved.name).toBe('Red wine')
    expect(saved.buyerIds).toBeUndefined()
  })

  it('accepts sum expressions and negative refund prices', async () => {
    const { user, props } = renderSheet()
    await user.type(screen.getByLabelText('Item'), 'Deposit refund')
    await user.type(screen.getByLabelText('Price'), '-10+2')
    await user.click(screen.getByRole('button', { name: /^Add( ·|$)/ }))

    expect(props.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Deposit refund',
        unit_price: -8,
        quantity: 1,
        total_price: -8,
      })
    )
  })

  it('calls onRemove when Remove is tapped on an existing item', async () => {
    const existing = {
      id: 'it-3',
      name: 'Snacks',
      unit_price: 4,
      quantity: 1,
      total_price: 4,
      category_id: null,
      item_shares: [{ member_id: 'you', shares: 1 }],
    }
    const { user, props } = renderSheet({ item: existing })
    await user.click(screen.getByRole('button', { name: /Remove/i }))
    await waitFor(() => expect(props.onRemove).toHaveBeenCalledTimes(1))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it('takes nothing more once it is closing', async () => {
    const { user, props } = renderSheet()
    await user.type(screen.getByLabelText('Item'), 'Milk')
    await user.type(screen.getByLabelText('Price'), '2')
    const add = screen.getByRole('button', { name: /^Add ·/ })
    expect(add.closest('[inert]')).toBeNull()
    await user.click(add)
    expect(add.closest('[inert]')).not.toBeNull()
    expect(props.onSave).toHaveBeenCalledTimes(1)
  })

  it('keeps Tab inside', async () => {
    const { user } = renderSheet({ categories: [] })
    screen.getByLabelText('Item').focus()
    await user.tab({ shift: true })
    // Add and Add another can't be pressed yet.
    expect(screen.getByRole('button', { name: /^Luca/ })).toHaveFocus()
    await user.tab()
    expect(screen.getByLabelText('Item')).toHaveFocus()
  })
})
