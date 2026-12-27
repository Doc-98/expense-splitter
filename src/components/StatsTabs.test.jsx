import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import StatsTabs from './StatsTabs'

describe('StatsTabs', () => {
  const tabs = [
    { key: 'categories', name: 'Categories', content: <p>Category list</p> },
    { key: 'groups', name: 'Groups', content: <p>Group list</p> },
    { key: 'budgets', name: 'Budgets', content: <p>Budget list</p> },
  ]

  it('shows the open tab content and reports clicks on other tabs', () => {
    const onOpen = vi.fn()
    render(<StatsTabs tabs={tabs} open="groups" onOpen={onOpen} />)

    expect(screen.getByText('Group list')).toBeInTheDocument()
    expect(screen.queryByText('Category list')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Categories' }))
    expect(onOpen).toHaveBeenCalledWith('categories')
  })

  it('falls back to the first tab if the open tab is no longer present', () => {
    const onOpen = vi.fn()
    render(<StatsTabs tabs={tabs.slice(0, 2)} open="budgets" onOpen={onOpen} />)

    expect(screen.getByText('Category list')).toBeInTheDocument()
    expect(screen.queryByText('Budget list')).not.toBeInTheDocument()
  })
})
