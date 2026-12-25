import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import GroupCard from './GroupCard'

beforeEach(() => {
  localStorage.clear()
})

function renderCard(props) {
  return render(
    <MemoryRouter>
      <GroupCard {...props} />
    </MemoryRouter>
  )
}

describe('GroupCard (motion-and-polish brief)', () => {
  const people = [
    { id: 'm1', name: 'Alice', avatarIcon: null },
    { id: 'm2', name: 'Bob', avatarIcon: null },
  ]

  it('shows group name, "You\'re owed" state, amount and people for a positive balance', () => {
    const { container } = renderCard({
      group: { id: 'g1', name: 'Rome Trip' },
      balance: { cents: 1550, code: 'EUR' },
      people,
    })
    expect(screen.getByText('Rome Trip')).toBeInTheDocument()
    expect(container.textContent).toMatch(/you're owed/i)
    expect(container.textContent).toContain('€15.50')
    expect(container.textContent).toContain('AB')
  })

  it('shows "You owe" for a negative balance', () => {
    const { container } = renderCard({
      group: { id: 'g2', name: 'Flat' },
      balance: { cents: -825, code: 'EUR' },
      people,
    })
    expect(container.textContent).toMatch(/you owe/i)
    expect(container.textContent).toContain('€8.25')
  })

  it('shows "All even" for a zero balance', () => {
    const { container } = renderCard({
      group: { id: 'g3', name: 'Dinner' },
      balance: { cents: 0, code: 'EUR' },
      people,
    })
    expect(container.textContent).toMatch(/all even/i)
  })

  it('shows just the group name when balances cannot load (no balance prop)', () => {
    const { container } = renderCard({
      group: { id: 'g4', name: 'Skiing' },
      balance: undefined,
      people,
    })
    expect(screen.getByText('Skiing')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/you're owed|you owe|all even/i)
  })

  it('links to the group route', () => {
    renderCard({
      group: { id: 'g-abc', name: 'Weekend' },
      balance: { cents: 100, code: 'EUR' },
      people,
    })
    expect(screen.getByRole('link')).toHaveAttribute('href', expect.stringContaining('g-abc'))
  })
})
