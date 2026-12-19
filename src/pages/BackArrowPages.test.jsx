import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import About from './About'
import Guide from './Guide'
import ScanSettings from './ScanSettings'

vi.mock('../supabaseClient', () => {
  const chain = new Proxy(
    {},
    { get: (_t, prop) => (prop === 'then' ? (res) => Promise.resolve({ data: null, error: null }).then(res) : () => chain) }
  )
  return { supabase: { from: () => chain, rpc: () => chain } }
})
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' }, displayName: 'Marco' }) }))

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname}</div>
}

const PAGES = [
  ['About', '/about', About],
  ['Guide', '/guide', Guide],
  ['ScanSettings', '/scan-settings', ScanSettings],
]

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

describe.each(PAGES)('%s back arrow', (_name, path, Page) => {
  function setup() {
    return render(
      <MemoryRouter initialEntries={['/other', path]} initialIndex={1}>
        <Where />
        <Routes>
          <Route path="/" element={<div>Home page</div>} />
          <Route path="/other" element={<div>Other page</div>} />
          <Route path={path} element={<Page />} />
        </Routes>
      </MemoryRouter>
    )
  }

  it('navigates to / when it is the first history entry', async () => {
    window.history.replaceState({ idx: 0 }, '')
    const user = userEvent.setup({ delay: null })
    setup()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/)
  })

  it('goes back one entry when history exists', async () => {
    window.history.replaceState({ idx: 2 }, '')
    const user = userEvent.setup({ delay: null })
    setup()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/other')
  })
})
