import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BillTiles from './BillTiles'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { today } from '../lib/dayWords'
import { onePayer } from '../lib/payerSplit'

const MEMBERS = [
  { id: 'you', name: 'You', active: true, avatarIcon: null },
  { id: 'marta', name: 'Marta', active: true, avatarIcon: null },
  { id: 'luca', name: 'Luca', active: true, avatarIcon: null },
]
const CATEGORIES = [{ id: 'cat-1', name: 'Food', color: '#4f7a5b' }]
const nameOf = (id) => MEMBERS.find((m) => m.id === id)?.name ?? id

function renderTiles(overrides = {}) {
  return render(
    <CurrencyProvider>
      <BillTiles
        members={MEMBERS}
        nameOf={nameOf}
        categories={CATEGORIES}
        categoryId={null}
        onCategory={vi.fn()}
        payers={onePayer('you')}
        total={-10}
        onPayers={vi.fn()}
        date={today()}
        onDate={vi.fn()}
        note=""
        onNote={vi.fn()}
        {...overrides}
      />
    </CurrencyProvider>,
  )
}

describe('BillTiles (black-box refunds and payer tile)', () => {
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

  it('shows "You", "You and Marta", and "3 people" on the Paid by tile', () => {
    const { rerender } = renderTiles({ payers: onePayer('you') })
    expect(screen.getByRole('button', { name: /Paid by/i })).toHaveTextContent('You')

    rerender(
      <CurrencyProvider>
        <BillTiles
          members={MEMBERS}
          nameOf={nameOf}
          categories={CATEGORIES}
          categoryId={null}
          onCategory={vi.fn()}
          payers={{ ids: ['you', 'marta'], typed: {} }}
          total={-10}
          onPayers={vi.fn()}
          date={today()}
          onDate={vi.fn()}
          note=""
          onNote={vi.fn()}
        />
      </CurrencyProvider>,
    )
    expect(screen.getByRole('button', { name: /Paid by/i })).toHaveTextContent('You and Marta')

    rerender(
      <CurrencyProvider>
        <BillTiles
          members={MEMBERS}
          nameOf={nameOf}
          categories={CATEGORIES}
          categoryId={null}
          onCategory={vi.fn()}
          payers={{ ids: ['you', 'marta', 'luca'], typed: {} }}
          total={-10}
          onPayers={vi.fn()}
          date={today()}
          onDate={vi.fn()}
          note=""
          onNote={vi.fn()}
        />
      </CurrencyProvider>,
    )
    expect(screen.getByRole('button', { name: /Paid by/i })).toHaveTextContent('3 people')
  })

  it('opens Paid by drawer for a -€10.00 refund split by two with minus before symbol and no €-', async () => {
    const user = userEvent.setup()
    renderTiles({
      payers: { ids: ['you', 'marta'], typed: {} },
      total: -10,
    })

    await user.click(screen.getByRole('button', { name: /Paid by/i }))

    const text = document.body.textContent ?? ''
    expect(text).toContain('-€10.00')
    expect(text).not.toContain('€-')
    const hasFormattedShare =
      text.includes('-€5.00') ||
      Array.from(document.querySelectorAll('input')).some((el) =>
        (el.getAttribute('placeholder') ?? '').includes('-€5.00'),
      )
    expect(hasFormattedShare).toBe(true)
  })
})
