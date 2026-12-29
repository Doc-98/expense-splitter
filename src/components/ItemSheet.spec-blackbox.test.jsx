import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ItemSheet from './ItemSheet'
import { CurrencyProvider } from '../context/CurrencyProvider'

const PEOPLE = [
  { id: 'you', name: 'You', active: true, avatarIcon: null },
  { id: 'marta', name: 'Marta', active: true, avatarIcon: null },
]
const CATEGORIES = [{ id: 'cat-1', name: 'Food', color: '#4f7a5b' }]
const nameOf = (id) => PEOPLE.find((p) => p.id === id)?.name ?? id

function renderSheet(overrides = {}) {
  const onSave = overrides.onSave ?? vi.fn()
  const onRemove = overrides.onRemove ?? vi.fn()
  const onClose = overrides.onClose ?? vi.fn()
  const utils = render(
    <CurrencyProvider>
      <ItemSheet
        item={null}
        people={PEOPLE}
        startWith={['you', 'marta']}
        myId="you"
        nameOf={nameOf}
        categories={CATEGORIES}
        billCategoryId={null}
        onSave={onSave}
        onRemove={onRemove}
        onClose={onClose}
        {...overrides}
      />
    </CurrencyProvider>,
  )
  return { ...utils, onSave, onRemove, onClose }
}

describe('ItemSheet (black-box refund items)', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  })

  afterEach(() => {
    delete window.matchMedia
  })

  it('saves a negative refund item and formats total with minus before symbol', async () => {
    const user = userEvent.setup()
    const { onSave } = renderSheet()

    await user.type(screen.getByLabelText('Item'), 'Returned coffee')
    await user.type(screen.getByLabelText('Price'), '-10')

    expect(document.body.textContent).toContain('-€10.00')
    expect(document.body.textContent).not.toContain('€-')

    const submit = screen.getByRole('button', { name: /^Add · /i })
    expect(submit).toHaveTextContent('-€10.00')
    await user.click(submit)
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Returned coffee',
        unit_price: -10,
        quantity: 1,
        total_price: -10,
        buyerIds: ['you', 'marta'],
      }),
    )
  })

  it('accepts decimal negative prices and sum expressions like "-10+2"', async () => {
    const user = userEvent.setup()
    const { onSave } = renderSheet()

    await user.type(screen.getByLabelText('Item'), 'Refund adjustment')
    await user.type(screen.getByLabelText('Price'), '-4.50')

    expect(document.body.textContent).toContain('-€4.50')
    expect(document.body.textContent).not.toContain('€-')

    await user.clear(screen.getByLabelText('Price'))
    await user.type(screen.getByLabelText('Price'), '-10+2')

    expect(document.body.textContent).toContain('-€8.00')
    expect(document.body.textContent).not.toContain('€-')

    const submit = screen.getByRole('button', { name: /^Add · /i })
    expect(submit).toHaveTextContent('-€8.00')
    await user.click(submit)
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        unit_price: -8,
        quantity: 1,
        total_price: -8,
      }),
    )
  })

  it('multiplies negative unit price by quantity when increasing quantity', async () => {
    const user = userEvent.setup()
    const { onSave } = renderSheet()

    await user.type(screen.getByLabelText('Item'), 'Bottle return')
    await user.type(screen.getByLabelText('Price'), '-3')
    await user.click(screen.getByRole('button', { name: 'One more' }))

    expect(document.body.textContent).toContain('-€6.00')
    expect(document.body.textContent).not.toContain('€-')

    const submit = screen.getByRole('button', { name: /^Add · /i })
    expect(submit).toHaveTextContent('-€6.00')
    await user.click(submit)
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        unit_price: -3,
        quantity: 2,
        total_price: -6,
      }),
    )
  })

  it('never displays -€0.00 or €- for zero or rounding-to-zero refund prices', async () => {
    const user = userEvent.setup()
    renderSheet()

    await user.type(screen.getByLabelText('Item'), 'Rounding check')
    await user.type(screen.getByLabelText('Price'), '-0.001')

    expect(document.body.textContent).not.toContain('-€0.00')
    expect(document.body.textContent).not.toContain('€-')

    await user.clear(screen.getByLabelText('Price'))
    await user.type(screen.getByLabelText('Price'), '0')

    expect(document.body.textContent).not.toContain('-€0.00')
    expect(document.body.textContent).not.toContain('€-')
  })

  it('shows an existing refund item with minus before symbol', () => {
    renderSheet({
      item: {
        id: 'i-1',
        name: 'Deposit refund',
        unit_price: -5,
        quantity: 2,
        total_price: -10,
        category_id: 'cat-1',
        item_shares: [
          { member_id: 'you', shares: 1 },
          { member_id: 'marta', shares: 1 },
        ],
      },
    })

    expect(document.body.textContent).toContain('-€10.00')
    expect(document.body.textContent).not.toContain('€-')
  })
})
