import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import GroupCard from './GroupCard'
import HomeBalance from './HomeBalance'
import MonthStoryInvite from './MonthStoryInvite'
import { rememberStorySeen } from '../lib/storySeen'

const total = (owed, owe, extra) => ({ code: 'EUR', owed, owe, left: 0, ...extra })
const text = () => screen.getByRole('region', { name: 'Your overall balance' })

describe('HomeBalance', () => {
  it('says the overall figure and what it is made of', () => {
    render(<HomeBalance totals={[total(6235, 2750)]} />)
    expect(text()).toHaveTextContent("Across your groups, you're owed")
    expect(text()).toHaveTextContent('€34.85')
    expect(text()).toHaveTextContent('Owed to you €62.35')
    expect(text()).toHaveTextContent('You owe €27.50')
  })

  it('leaves out the breakdown when it all goes one way', () => {
    render(<HomeBalance totals={[total(0, 2750)]} />)
    expect(text()).toHaveTextContent('Across your groups, you owe')
    expect(text()).not.toHaveTextContent('Owed to you')
  })

  it('tells all even from evening out', () => {
    const { rerender } = render(<HomeBalance totals={[total(0, 0)]} />)
    expect(text()).toHaveTextContent("You're all even")
    rerender(<HomeBalance totals={[total(500, 500)]} />)
    expect(text()).toHaveTextContent('it evens out')
    expect(text()).toHaveTextContent('Owed to you €5.00')
  })

  it('gives every currency its own line', () => {
    render(<HomeBalance totals={[total(500, 0), { code: 'USD', owed: 0, owe: 900, left: 1 }]} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(text()).toHaveTextContent("Includes a group you've left.")
  })
})

describe('GroupCard', () => {
  const card = (props) => render(<MemoryRouter><GroupCard group={{ id: 'g1', name: 'Flat 3B' }} {...props} /></MemoryRouter>)

  it('says where you stand, and works without knowing it', () => {
    const { unmount } = card({ balance: { cents: -2750, code: 'EUR' }, people: [{ id: 'a', name: 'Anna' }] })
    expect(screen.getByRole('link', { name: /^Flat 3B You owe €27.50$/ })).toHaveAttribute('href', '/groups/g1')
    unmount()
    const owed = card({ balance: { cents: 1550, code: 'EUR' } })
    expect(screen.getByRole('link', { name: /You're owed €15.50$/ })).toBeInTheDocument()
    owed.unmount()
    card({ balance: { cents: 0, code: 'EUR' } })
    expect(screen.getByRole('link', { name: 'Flat 3B All even' })).toBeInTheDocument()
  })

  it('needs only the name', () => {
    card()
    expect(screen.getByRole('link', { name: 'Flat 3B' })).toBeInTheDocument()
  })
})

describe('MonthStoryInvite', () => {
  const invite = (now, months = ['2026-11']) => render(<MemoryRouter><MonthStoryInvite months={months} now={now} /></MemoryRouter>)

  it('offers last month early in the next one, until it was opened', () => {
    const { unmount } = invite(new Date(2026, 11, 3))
    expect(screen.getByRole('link', { name: /Your November is ready/ })).toHaveAttribute('href', '/stats/month?m=2026-11')
    unmount()
    rememberStorySeen('2026-11')
    invite(new Date(2026, 11, 3))
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    localStorage.clear()
  })

  it('stays for the first ten days, over the new year too', () => {
    const { unmount } = invite(new Date(2027, 0, 10), ['2026-12'])
    expect(screen.getByRole('link')).toHaveAttribute('href', '/stats/month?m=2026-12')
    unmount()
    invite(new Date(2027, 0, 11), ['2026-12'])
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('stays away later in the month, and when nothing was spent', () => {
    invite(new Date(2026, 11, 20))
    invite(new Date(2026, 11, 3), ['2026-10'])
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
