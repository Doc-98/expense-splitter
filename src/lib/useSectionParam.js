import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

// The active Settings / Group Settings section, kept in the `?section=<id>`
// query param instead of component state — a refresh keeps the tab and a
// link can open a given section. An unknown or missing value reads as
// `defaultId`. Switching replaces the history entry (tab clicks don't pile
// up, and Back still leaves the page) and keeps every other query param.
export function resolveSection(raw, ids, defaultId) {
  return ids.includes(raw) ? raw : defaultId
}

export function useSectionParam(ids, defaultId) {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeId = resolveSection(searchParams.get('section'), ids, defaultId)
  const setActiveId = useCallback(
    (id) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.set('section', id)
          return next
        },
        { replace: true }
      )
    },
    [setSearchParams]
  )
  return [activeId, setActiveId]
}
