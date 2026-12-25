import { beforeEach, describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { CurrencyProvider } from '../context/CurrencyProvider'
import FoundSoFar from './FoundSoFar'

beforeEach(() => {
  localStorage.clear()
})

function renderFound(items) {
  return render(
    <CurrencyProvider>
      <FoundSoFar items={items} />
    </CurrencyProvider>
  )
}

describe('FoundSoFar (motion-and-polish brief)', () => {
  it('shows the running total as scanned items arrive', () => {
    const { container, rerender } = renderFound([
      { name: 'Milk', quantity: 1, total_price: 2.5 },
      { name: 'Bread', quantity: 2, total_price: 3.0 },
    ])
    expect(container.textContent).toContain('€5.50')

    rerender(
      <CurrencyProvider>
        <FoundSoFar
          items={[
            { name: 'Milk', quantity: 1, total_price: 2.5 },
            { name: 'Bread', quantity: 2, total_price: 3.0 },
            { name: 'Coffee', quantity: 1, total_price: 4.5 },
          ]}
        />
      </CurrencyProvider>
    )
    expect(container.textContent).toContain('€10.00')
  })

  it('handles an empty items list without crashing', () => {
    const { container } = renderFound([])
    expect(container).toBeTruthy()
  })
})
