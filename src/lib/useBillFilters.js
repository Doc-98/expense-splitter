import { useEffect, useMemo, useRef, useState } from 'react'
import { filterBills, searchBills, billTotal } from './billFilters'
import { useEscapeKey } from './useEscapeKey'
import { isTypingTarget } from './isTypingTarget'
import { groupFilterStateCache } from './groupFilterState'

// The group page's search box and filters panel: what's typed, which tags
// and price range are picked, whether each is open, and the bills left
// once they're applied (filterBills, billFilters.js). With the Sticky
// filters preference on, all of it is kept per group in
// groupFilterStateCache, so opening a bill and coming back finds it as it
// was. `isConfirming` pauses the Escape handlers while a confirm sheet is
// up, same as the page's own.
export function useBillFilters({ groupId, bills, stickyFilters, isConfirming }) {
  // Only actually consulted when stickyFilters is on (see the state
  // declarations below and the write-back effect further down) —
  // groupFilterStateCache.js has the full reasoning for why this is
  // deliberately in-memory only, not mirrored to sessionStorage like most
  // of this app's other caches.
  const cachedFilters = stickyFilters ? groupFilterStateCache.get(groupId) : undefined

  // Every piece of filter-related state below seeds from cachedFilters
  // when stickyFilters is on and this group has a cached entry (a return
  // trip from a bill, most commonly) — otherwise the same plain defaults
  // as before this preference existed. See the write-back effect further
  // down for the other half of this.
  const [searchQuery, setSearchQuery] = useState(cachedFilters?.searchQuery ?? '')
  // Collapsed by default — a search bar plus a filters panel is a lot of
  // screen real estate for something you might not touch for a while if
  // you're just adding bills and settling up, not digging through old
  // ones. The search icon that opens it lives in the page's header row;
  // the section itself also carries its own ↑ to retract (see
  // BillSearchPanel.jsx), and "/" opens it too (see the keydown effect
  // below), matching whichever way it was closed.
  const [searchOpen, setSearchOpen] = useState(cachedFilters?.searchOpen ?? false)
  // Same Escape-to-close convention as the filters panel just below — an
  // inline panel toggled by its own button, same shape as filtersOpen, so
  // it gets the same treatment.
  useEscapeKey(() => setSearchOpen(false), searchOpen && !isConfirming)
  // "/" jumps straight to this (see the keydown effect below), same
  // shortcut GitHub/Slack use for their own search boxes — so it needs a
  // real DOM node to call .focus() on, not just the value/onChange state
  // every other input on this page gets away with.
  const searchInputRef = useRef(null)
  // Focuses the search box the moment it actually mounts — searchOpen and
  // the ref becoming usable happen a render apart, so the keydown handler
  // below can't just call .focus() straight after setSearchOpen(true) and
  // expect the DOM node to already exist yet. Also fires on a sticky-
  // filters remount that restores an already-open search box — harmless,
  // just re-focuses it same as opening it fresh would.
  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus()
  }, [searchOpen])
  const [filtersOpen, setFiltersOpen] = useState(cachedFilters?.filtersOpen ?? false)
  useEscapeKey(() => setFiltersOpen(false), filtersOpen && !isConfirming)
  const [selectedTagIds, setSelectedTagIds] = useState(cachedFilters?.selectedTagIds ?? new Set())
  const [tagMatchMode, setTagMatchMode] = useState(cachedFilters?.tagMatchMode ?? 'any')
  // [min, max] the bills' totals must fall within. The upper end is
  // Infinity while it's left at the slider's far right: "no upper limit",
  // not "the priciest bill when the page loaded". A number captured at
  // load went stale as soon as a bill's total grew past it (a bill created
  // at 0, then given its first item), which hid that bill behind "No bills
  // match these filters" with nothing visibly filtered. A number is only
  // stored once someone actually drags the top end down (setPriceMax), so
  // a range narrowed on purpose still isn't widened by a pricier bill.
  const [priceRange, setPriceRange] = useState(cachedFilters?.priceRange ?? [0, Infinity])

  const priceBounds =
    bills && bills.length > 0 ? { min: 0, max: Math.max(1, Math.ceil(Math.max(...bills.map(billTotal)))) } : null
  // What the slider shows, kept inside the current bounds: the open upper
  // end sits at the far right, and a stored end beyond a bound that has
  // since shrunk (the priciest bill deleted) sits on that bound.
  const priceSliderRange = priceBounds
    ? [Math.min(priceRange[0], priceBounds.max), Math.min(priceRange[1], priceBounds.max)]
    : null
  const priceFilterActive = Boolean(
    priceSliderRange && (priceSliderRange[0] > priceBounds.min || priceSliderRange[1] < priceBounds.max)
  )
  const filtersActive = selectedTagIds.size > 0 || priceFilterActive
  // Search/tags/price all apply before pagination — Pagination and the
  // month/day grouping only ever see whatever's left after filtering, same
  // as they only ever saw the full list before this feature existed.
  // Searching for similar names is the costly part, so it only reruns when
  // the bills or what's typed change, not on every render of the page.
  const { bills: foundBills, closeMatches } = useMemo(() => searchBills(bills || [], searchQuery), [bills, searchQuery])
  const filteredBills = useMemo(
    () =>
      filterBills(foundBills, {
        tagIds: selectedTagIds,
        tagMode: tagMatchMode,
        minPrice: priceRange[0],
        maxPrice: priceRange[1],
      }),
    [foundBills, selectedTagIds, tagMatchMode, priceRange]
  )

  // "/" jumps straight to the search box, from anywhere on the page —
  // independent of the list's own keyboard navigation (works in select
  // mode, or with zero bills currently matching a filter, since the box
  // itself is still there to change either of those). Opens the search
  // section first if it's currently collapsed — the useEffect above
  // handles actually focusing it once it's mounted; the direct .focus()
  // call here is for the already-open case, where there's no mount to
  // wait on.
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key !== '/' || isTypingTarget(document.activeElement)) return
      e.preventDefault()
      setSearchOpen(true)
      searchInputRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // The write half of the Sticky filters preference (see cachedFilters
  // above) — keeps groupFilterStateCache current with exactly what's on
  // screen so a later remount of this same group (opening a bill, then
  // coming back) can restore it. A no-op whenever the preference is off,
  // same as every write below it would otherwise do nothing useful with.
  // The page of results deliberately isn't part of this — only the actual
  // filter criteria are "sticky," not which page you'd scrolled to.
  useEffect(() => {
    if (!stickyFilters) return
    groupFilterStateCache.set(groupId, {
      searchQuery,
      searchOpen,
      filtersOpen,
      selectedTagIds,
      tagMatchMode,
      priceRange,
    })
  }, [stickyFilters, groupId, searchQuery, searchOpen, filtersOpen, selectedTagIds, tagMatchMode, priceRange])

  function setPriceMin(value) {
    setPriceRange(([, hi]) => [value, hi])
  }

  // Dragged all the way right means no upper limit again (see priceRange).
  function setPriceMax(value) {
    const openEnded = priceBounds && value >= priceBounds.max
    setPriceRange(([lo]) => [lo, openEnded ? Infinity : value])
  }

  function toggleTag(tagId) {
    setSelectedTagIds((prev) => {
      const next = new Set(prev)
      if (next.has(tagId)) next.delete(tagId)
      else next.add(tagId)
      return next
    })
  }

  function clearFilters() {
    setSearchQuery('')
    setSelectedTagIds(new Set())
    setTagMatchMode('any')
    setPriceRange([0, Infinity])
  }

  return {
    searchQuery,
    setSearchQuery,
    searchOpen,
    setSearchOpen,
    searchInputRef,
    filtersOpen,
    setFiltersOpen,
    selectedTagIds,
    toggleTag,
    tagMatchMode,
    setTagMatchMode,
    priceBounds,
    priceRange,
    priceSliderRange,
    setPriceMin,
    setPriceMax,
    filtersActive,
    filteredBills,
    closeMatches,
    clearFilters,
  }
}
