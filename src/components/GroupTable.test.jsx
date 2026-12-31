import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import GroupTable from './GroupTable'

const people = (count) => Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `Person ${i + 1}`, avatarIcon: null }))
const open = (count, props) =>
  render(<GroupTable name="Household" people={people(count)} count={count} seat={{ name: 'Nina', person: null, look: 'empty' }} {...props} />)

describe('a group around a table', () => {
  it('says how many they are, when that is known', () => {
    open(1)
    expect(screen.getByText('Household')).toBeInTheDocument()
    expect(screen.getByText('1 person')).toBeInTheDocument()
    open(3)
    expect(screen.getByText('3 people')).toBeInTheDocument()
    open(4, { count: null })
    expect(screen.queryByText('4 people')).not.toBeInTheDocument()
  })

  it('shows eleven others by name, and past that ten and how many more', () => {
    const { unmount } = open(11)
    expect(screen.getAllByText(/^Person/)).toHaveLength(11)
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument()
    unmount()
    open(14)
    expect(screen.getAllByText(/^Person/)).toHaveLength(10)
    expect(screen.getByText('+4')).toBeInTheDocument()
  })
})
