import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import GroupTable from './GroupTable'

function makePeople(total) {
  const names = [
    'Marta',
    'Luca',
    'Nadia',
    'Paolo',
    'Elena',
    'Sara',
    'Davide',
    'Chiara',
    'Matteo',
    'Sofia',
    'Leo',
    'Giulia',
    'Marco',
    'Irene',
  ]
  return Array.from({ length: total }, (_, i) => ({
    id: `p-${i + 1}`,
    name: names[i % names.length],
    avatar_icon: null,
  }))
}

describe('GroupTable', () => {
  it('uses singular "1 person" for a group of one', () => {
    render(
      <GroupTable
        name="Solo Trip"
        people={makePeople(1)}
        count={1}
        seat={{ name: '', look: 'empty' }}
      />
    )
    expect(screen.getByText('Solo Trip')).toBeInTheDocument()
    expect(screen.getByText(/1 person\b/i)).toBeInTheDocument()
    expect(screen.queryByText(/1 people/i)).not.toBeInTheDocument()
  })

  it('uses plural count for multiple people', () => {
    render(
      <GroupTable
        name="Household"
        people={makePeople(3)}
        count={3}
        seat={{ name: '', look: 'empty' }}
      />
    )
    expect(screen.getByText('Household')).toBeInTheDocument()
    expect(screen.getByText(/3 people\b/i)).toBeInTheDocument()
  })

  it('shows "?" for an empty seat when blank, then the uppercase initial once named', () => {
    const { rerender } = render(
      <GroupTable
        name="Household"
        people={makePeople(2)}
        count={2}
        seat={{ name: '', look: 'empty' }}
      />
    )
    expect(screen.getByText('?')).toBeInTheDocument()

    rerender(
      <GroupTable
        name="Household"
        people={makePeople(2)}
        count={2}
        seat={{ name: '   ', look: 'empty' }}
      />
    )
    expect(screen.getByText('?')).toBeInTheDocument()

    rerender(
      <GroupTable
        name="Household"
        people={makePeople(2)}
        count={2}
        seat={{ name: 'nadia', look: 'empty' }}
      />
    )
    expect(screen.getByText('N')).toBeInTheDocument()
    expect(screen.queryByText('?')).not.toBeInTheDocument()

    rerender(
      <GroupTable
        name="Household"
        people={makePeople(2)}
        count={2}
        seat={{ name: '', look: 'empty' }}
      />
    )
    expect(screen.getByText('?')).toBeInTheDocument()
  })

  it('shows "+N" when there are more than 11 other people', () => {
    const { rerender } = render(
      <GroupTable
        name="Big Trip"
        people={makePeople(11)}
        count={11}
        seat={{ name: '', look: 'empty' }}
      />
    )
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()

    rerender(
      <GroupTable
        name="Big Trip"
        people={makePeople(14)}
        count={14}
        seat={{ name: '', look: 'empty' }}
      />
    )
    expect(screen.getByText('+3')).toBeInTheDocument()
    expect(screen.getByText(/14 people\b/i)).toBeInTheDocument()
  })

  it('renders kept, arrived, and turned seat looks without crashing', () => {
    const person = { id: 'p-franco', name: 'Franco', avatar_icon: null }
    for (const look of ['kept', 'arrived', 'turned']) {
      const { unmount } = render(
        <GroupTable
          name="Household"
          people={makePeople(2)}
          count={3}
          seat={{ name: 'Franco', person, look }}
        />
      )
      expect(screen.getByText('Household')).toBeInTheDocument()
      unmount()
    }
  })

  it('renders a very long group name intact in the DOM', () => {
    const longName = 'Summer Coastal Vacation With Friends From University And Extended Family Across Three Islands'
    render(
      <GroupTable
        name={longName}
        people={makePeople(2)}
        count={2}
        seat={{ name: '', look: 'empty' }}
      />
    )
    expect(screen.getByText(longName)).toBeInTheDocument()
  })
})
