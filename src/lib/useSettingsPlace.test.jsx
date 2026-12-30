import { describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useSettingsPlace } from './useSettingsPlace'

const CONFIG = {
  ids: ['profile', 'layout', 'notifications', 'budgets', 'scan', 'groups', 'help', 'guide', 'updates', 'about'],
  aliases: { members: 'people', guests: 'people' },
  parents: { guide: 'help', updates: 'help', about: 'help' },
}

const GROUP_CONFIG = {
  ids: ['general', 'people', 'categories', 'subscriptions', 'budgets', 'data', 'danger'],
  aliases: { members: 'people', guests: 'people' },
  parents: {},
}

let currentLocation = null

function LocationProbe() {
  const location = useLocation()
  currentLocation = location.pathname + location.search
  return <div data-testid="where">{currentLocation}</div>
}

function makeWrapper(entries) {
  currentLocation = null
  return function Wrapper({ children }) {
    return (
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <LocationProbe />
        <Routes>
          <Route path="/prev" element={<div>Previous</div>} />
          <Route path="/settings" element={children} />
          <Route path="/groups/grp-1/settings" element={children} />
        </Routes>
      </MemoryRouter>
    )
  }
}

function usePlaceWithNav(options) {
  const place = useSettingsPlace(options)
  const location = useLocation()
  const navigate = useNavigate()
  return { ...place, pathname: location.pathname, search: location.search, navigate }
}

describe('useSettingsPlace', () => {
  it('returns null activeId when ?section= is missing or unknown', () => {
    const missing = renderHook(() => usePlaceWithNav({ ...CONFIG, stacked: true }), {
      wrapper: makeWrapper(['/settings']),
    })
    expect(missing.result.current.activeId).toBeNull()
    expect(missing.result.current.parent).toBeNull()
    expect(missing.result.current.wasOpened).toBe(false)

    const unknown = renderHook(() => usePlaceWithNav({ ...CONFIG, stacked: true }), {
      wrapper: makeWrapper(['/settings?section=does-not-exist']),
    })
    expect(unknown.result.current.activeId).toBeNull()
    expect(unknown.result.current.parent).toBeNull()
  })

  it('resolves known section ids and aliases from ?section=', () => {
    const known = renderHook(() => usePlaceWithNav({ ...CONFIG, stacked: true }), {
      wrapper: makeWrapper(['/settings?section=budgets']),
    })
    expect(known.result.current.activeId).toBe('budgets')
    expect(known.result.current.parent).toBeNull()

    const members = renderHook(() => usePlaceWithNav({ ...GROUP_CONFIG, stacked: true }), {
      wrapper: makeWrapper(['/groups/grp-1/settings?section=members']),
    })
    expect(members.result.current.activeId).toBe('people')

    const guests = renderHook(() => usePlaceWithNav({ ...GROUP_CONFIG, stacked: true }), {
      wrapper: makeWrapper(['/groups/grp-1/settings?section=guests']),
    })
    expect(guests.result.current.activeId).toBe('people')
  })

  it('reports parent for pages under Help', () => {
    const { result } = renderHook(() => usePlaceWithNav({ ...CONFIG, stacked: true }), {
      wrapper: makeWrapper(['/settings?section=guide']),
    })
    expect(result.current.activeId).toBe('guide')
    expect(result.current.parent).toBe('help')
  })

  it('pushes history steps when stacked, closes one step at a time, and leaves all the way out', () => {
    const { result } = renderHook(() => usePlaceWithNav({ ...CONFIG, stacked: true }), {
      wrapper: makeWrapper(['/prev', '/settings']),
    })

    act(() => result.current.open('help'))
    expect(result.current.activeId).toBe('help')
    expect(result.current.search).toBe('?section=help')
    expect(result.current.wasOpened).toBe(true)

    act(() => result.current.open('guide'))
    expect(result.current.activeId).toBe('guide')
    expect(result.current.parent).toBe('help')
    expect(result.current.search).toBe('?section=guide')

    // One step back returns to Help.
    act(() => result.current.close())
    expect(result.current.activeId).toBe('help')
    expect(result.current.search).toBe('?section=help')

    // Another step back returns to the base settings page.
    act(() => result.current.close())
    expect(result.current.activeId).toBeNull()
    expect(result.current.search).toBe('')

    // Opening Help then Guide and calling leave() exits all the way to the base page.
    act(() => result.current.open('help'))
    act(() => result.current.open('guide'))
    act(() => result.current.leave())
    expect(result.current.activeId).toBeNull()
    expect(result.current.pathname).toBe('/settings')
    expect(result.current.search).toBe('')
  })

  it('returns to Help from a directly opened Help subpage on close(), and straight to base on leave()', () => {
    const oneStep = renderHook(() => usePlaceWithNav({ ...CONFIG, stacked: true }), {
      wrapper: makeWrapper(['/prev', '/settings?section=updates']),
    })
    act(() => oneStep.result.current.close())
    expect(oneStep.result.current.activeId).toBe('help')
    act(() => oneStep.result.current.close())
    expect(oneStep.result.current.activeId).toBeNull()

    const allOut = renderHook(() => usePlaceWithNav({ ...CONFIG, stacked: true }), {
      wrapper: makeWrapper(['/prev', '/settings?section=about']),
    })
    act(() => allOut.result.current.leave())
    expect(allOut.result.current.activeId).toBeNull()
    expect(allOut.result.current.search).toBe('')
  })

  it('uses browser back the same as close() when stacked', () => {
    const { result } = renderHook(() => usePlaceWithNav({ ...CONFIG, stacked: true }), {
      wrapper: makeWrapper(['/prev', '/settings']),
    })

    act(() => result.current.open('help'))
    act(() => result.current.open('guide'))
    act(() => result.current.navigate(-1))
    expect(result.current.activeId).toBe('help')
    act(() => result.current.navigate(-1))
    expect(result.current.activeId).toBeNull()
    expect(result.current.pathname).toBe('/settings')
  })

  it('replaces history when not stacked, except for pages under Help', () => {
    const { result } = renderHook(() => usePlaceWithNav({ ...CONFIG, stacked: false }), {
      wrapper: makeWrapper(['/prev', '/settings']),
    })

    act(() => result.current.open('layout'))
    expect(result.current.activeId).toBe('layout')

    act(() => result.current.open('budgets'))
    expect(result.current.activeId).toBe('budgets')

    // Going back skips layout and leaves /settings for /prev.
    act(() => result.current.navigate(-1))
    expect(currentLocation).toBe('/prev')
  })

  it('pushes history for Help child pages even when not stacked', () => {
    const { result } = renderHook(() => usePlaceWithNav({ ...CONFIG, stacked: false }), {
      wrapper: makeWrapper(['/prev', '/settings']),
    })

    act(() => result.current.open('help'))
    act(() => result.current.open('guide'))
    expect(result.current.activeId).toBe('guide')
    expect(result.current.parent).toBe('help')

    act(() => result.current.navigate(-1))
    expect(result.current.activeId).toBe('help')
    expect(result.current.pathname).toBe('/settings')
  })

  it('replace(id) switches section without pushing a history step', () => {
    const { result } = renderHook(() => usePlaceWithNav({ ...CONFIG, stacked: true }), {
      wrapper: makeWrapper(['/prev', '/settings?section=profile']),
    })

    act(() => result.current.replace('layout'))
    expect(result.current.activeId).toBe('layout')
    expect(result.current.search).toBe('?section=layout')

    act(() => result.current.navigate(-1))
    expect(currentLocation).toBe('/prev')
  })
})

describe('steps back that stay right', () => {
  const start = (stacked, entries) =>
    renderHook((props) => usePlaceWithNav({ ...CONFIG, ...props }), {
      wrapper: makeWrapper(entries),
      initialProps: { stacked },
    })

  it('puts the page under the section only once, whatever the layout is changed to', () => {
    const { result, rerender } = start(false, ['/prev', '/settings?section=layout'])
    act(() => result.current.putOnPage())
    rerender({ stacked: true })
    act(() => result.current.putOnPage())
    act(() => result.current.navigate(-1))
    expect(currentLocation).toBe('/settings')
    act(() => result.current.navigate(-1))
    expect(currentLocation).toBe('/prev')
  })

  it('still has the page under it after changing tab', () => {
    const { result, rerender } = start(true, ['/prev', '/settings'])
    act(() => result.current.open('layout'))
    rerender({ stacked: false })
    act(() => result.current.open('budgets'))
    rerender({ stacked: true })
    expect(result.current.wasOpened).toBe(true)
    act(() => result.current.close())
    expect(currentLocation).toBe('/settings')
    act(() => result.current.navigate(-1))
    expect(currentLocation).toBe('/prev')
  })

  it('leaves nothing of Help behind when a page under it is left for another tab', () => {
    const { result } = start(false, ['/prev', '/settings?section=help'])
    act(() => result.current.open('guide'))
    act(() => result.current.open('budgets'))
    expect(result.current.activeId).toBe('budgets')
    act(() => result.current.navigate(-1))
    expect(currentLocation).toBe('/prev')
  })

  it('takes the last of two taps in a row', () => {
    const { result } = start(false, ['/prev', '/settings?section=help'])
    act(() => result.current.open('guide'))
    act(() => {
      result.current.open('budgets')
      result.current.open('layout')
    })
    expect(result.current.activeId).toBe('layout')
    act(() => result.current.navigate(-1))
    expect(currentLocation).toBe('/prev')
  })
})
