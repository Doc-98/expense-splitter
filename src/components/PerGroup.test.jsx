import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, it } from 'vitest'
import PerGroup from './PerGroup'

function Page() {
  const [n, setN] = useState(0)
  return (
    <>
      <button type="button" onClick={() => setN(n + 1)}>{`${n} done`}</button>
      <Link to="?again">Same group</Link>
      <Link to="/groups/b/work">Other group</Link>
    </>
  )
}

it('starts a page afresh in another group, and only then', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/groups/a/work']}>
      <Routes>
        <Route path="/groups/:groupId" element={<PerGroup />}>
          <Route path="work" element={<Page />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  await user.click(screen.getByRole('button'))
  await user.click(screen.getByText('Same group'))
  expect(screen.getByRole('button')).toHaveTextContent('1 done')
  await user.click(screen.getByText('Other group'))
  expect(screen.getByRole('button')).toHaveTextContent('0 done')
})
