import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import SettingsShell from './SettingsShell'
import { BellIcon } from './icons'
import { useSettingsPlace } from '../lib/useSettingsPlace'

const SECTIONS = ['one', 'two', 'three'].map((id) => ({ id, label: `Section ${id}`, status: `About ${id}`, Icon: BellIcon }))
const SUBPAGES = [{ id: 'inner', label: 'Inner page' }]

function Page({ look }) {
  const place = useSettingsPlace({
    ids: [...SECTIONS, ...SUBPAGES].map(({ id }) => id),
    aliases: { deux: 'two' },
    parents: { inner: 'three' },
    stacked: look !== 'strip',
  })
  return (
    <>
      <output>{useLocation().search}</output>
      <SettingsShell
        look={look}
        title="Settings"
        sections={SECTIONS}
        subpages={SUBPAGES}
        place={place}
        homeId="one"
        hero={{ name: 'Alice', status: 'Name and avatar' }}
        cards={[{ title: 'More', ids: ['two', 'three', 'unknown'] }]}
        tiles={[{ id: 'two' }, { id: 'three' }, { id: 'unknown' }]}
        back={{ fallback: '/' }}
      >
        {(id, open) => (
          <>
            <p>Content of {id}</p>
            {id === 'two' && <input aria-label="A field" />}
            {id === 'two' && <div data-testid="wide" style={{ overflowX: 'auto' }} />}
            {id === 'two' && <div className="sheet-backdrop">Around a sheet</div>}
            {id === 'three' && <button onClick={() => open('inner')}>Further in</button>}
          </>
        )}
      </SettingsShell>
    </>
  )
}
const show = (look, search = '') =>
  render(
    <MemoryRouter initialEntries={[`/settings${search}`]}>
      <Page look={look} />
    </MemoryRouter>
  )
const address = () => screen.getByRole('status').textContent

beforeEach(() => {
  window.scrollTo = vi.fn()
})

describe('overview', () => {
  it('opens a section as a page of its own, and goes back with the focus on its line', async () => {
    const user = userEvent.setup()
    show('list')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Settings')
    await user.click(screen.getByRole('button', { name: /Section two/ }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Section two')
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
    expect(address()).toBe('?section=two')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(address()).toBe('')
    expect(screen.getByRole('button', { name: /Section two/ })).toHaveFocus()
  })

  it('goes back one step at a time from a page inside a section', async () => {
    const user = userEvent.setup()
    show('list')
    await user.click(screen.getByRole('button', { name: /Section three/ }))
    await user.click(screen.getByRole('button', { name: 'Further in' }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Inner page')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('Content of three')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Settings')
  })
})

describe('strip', () => {
  const swipe = (target, [x1, y1], [x2, y2]) => {
    fireEvent.touchStart(target, { touches: [{ clientX: x1, clientY: y1 }] })
    fireEvent.touchEnd(target, { changedTouches: [{ clientX: x2, clientY: y2 }] })
  }
  const current = () => within(screen.getByRole('navigation')).getByRole('button', { current: 'page' }).textContent

  it('starts on the first section, and swipes through the others', () => {
    show('strip')
    expect(current()).toBe('Section one')
    swipe(screen.getByText('Content of one'), [300, 200], [200, 210])
    expect(current()).toBe('Section two')
    expect(screen.getByText('Content of two')).toBeInTheDocument()
    swipe(screen.getByText('Content of two'), [200, 200], [300, 210])
    expect(current()).toBe('Section one')
    // Nothing before the first.
    swipe(screen.getByText('Content of one'), [200, 200], [300, 210])
    expect(current()).toBe('Section one')
  })

  it.each([
    ['a scroll', [300, 200], [220, 400]],
    ['a short one', [300, 200], [260, 200]],
    ["one from the edge, the phone's own back", [10, 200], [200, 200]],
  ])('leaves %s alone', (_name, from, to) => {
    show('strip', '?section=two')
    swipe(screen.getByText('Content of two'), from, to)
    expect(current()).toBe('Section two')
  })

  it('stays while a sheet is open over it', () => {
    show('strip', '?section=two')
    swipe(screen.getByText('Around a sheet'), [300, 200], [200, 200])
    expect(current()).toBe('Section two')
  })

  it('leaves one on a field, or on something that scrolls sideways itself, alone', () => {
    show('strip', '?section=two')
    swipe(screen.getByLabelText('A field'), [300, 200], [200, 200])
    const wide = screen.getByTestId('wide')
    Object.defineProperty(wide, 'scrollWidth', { value: 600 })
    Object.defineProperty(wide, 'clientWidth', { value: 200 })
    swipe(wide, [300, 200], [200, 200])
    expect(current()).toBe('Section two')
  })

  it('keeps the tab on for a page inside its section, with a way back and the focus', async () => {
    const user = userEvent.setup()
    show('strip', '?section=three')
    await user.click(screen.getByRole('button', { name: 'Further in' }))
    expect(current()).toBe('Section three')
    expect(screen.getByRole('heading', { level: 2, name: 'Inner page' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Section three' }))
    expect(screen.getByText('Content of three')).toBeInTheDocument()
  })
})

describe('tiles', () => {
  it('opens a section in a drawer, and closes it from further in at once', async () => {
    const user = userEvent.setup()
    show('tiles')
    await user.click(screen.getByRole('button', { name: /Section three/ }))
    expect(screen.getByRole('dialog', { name: 'Section three' })).toHaveTextContent('Content of three')
    await user.click(screen.getByRole('button', { name: 'Further in' }))
    const drawer = screen.getByRole('dialog', { name: 'Inner page' })
    expect(drawer).toHaveTextContent('Content of inner')
    expect(drawer).toHaveFocus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    // And it's not back for the section it was in.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Settings')
  })

  it('closes at once from further in, opened by a link', async () => {
    const user = userEvent.setup()
    show('tiles', '?section=inner')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('closes all the way with its ×, also from further in', async () => {
    const user = userEvent.setup()
    show('tiles')
    await user.click(screen.getByRole('button', { name: /Section three/ }))
    await user.click(screen.getByRole('button', { name: 'Further in' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(address()).toBe(''))
  })

  it('goes a step back inside the drawer', async () => {
    const user = userEvent.setup()
    show('tiles')
    await user.click(screen.getByRole('button', { name: /Section three/ }))
    await user.click(screen.getByRole('button', { name: 'Further in' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('dialog', { name: 'Section three' })).toHaveTextContent('Content of three')
  })
})

it.each(['list', 'strip', 'tiles'])('still opens a section by a name it used to have (%s)', (look) => {
  show(look, '?section=deux')
  expect(screen.getByText('Content of two')).toBeInTheDocument()
})

it.each(['list', 'strip', 'tiles'])('ignores a section there isn’t (%s)', (look) => {
  show(look, '?section=nonsense')
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Settings')
  expect(screen.queryByText('Content of nonsense')).not.toBeInTheDocument()
})
