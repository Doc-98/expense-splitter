import { afterEach, describe, it, expect } from 'vitest'
import { getGroupViewPreferences, setGroupViewPreferences } from './groupViewPreferences'

afterEach(() => {
  localStorage.clear()
})

const BASE_DEFAULTS = {
  showQuickStats: true,
  showLentBorrowedStatus: true,
  uninvolvedBillDisplay: 'dash',
  stickyFilters: false,
  highlightFullBalanceLine: true,
  netBalanceStyle: 'top',
  paymentFormLayout: 'dropdowns',
  itemCategoryDisplay: 'label',
}

describe('getGroupViewPreferences', () => {
  it("shows each item's category under it by default, and remembers switching to grouped", () => {
    expect(getGroupViewPreferences().itemCategoryDisplay).toBe('label')
    setGroupViewPreferences({ itemCategoryDisplay: 'grouped' })
    expect(getGroupViewPreferences()).toEqual({ ...BASE_DEFAULTS, itemCategoryDisplay: 'grouped' })
  })

  it('defaults both display preferences to visible, sticky filters off, small avatars, whole-line balance highlighting, and dropdown payment fields', () => {
    expect(getGroupViewPreferences()).toEqual(BASE_DEFAULTS)
  })

  it('persists a partial update without disturbing the other preferences', () => {
    setGroupViewPreferences({ showQuickStats: false })
    expect(getGroupViewPreferences()).toEqual({ ...BASE_DEFAULTS, showQuickStats: false })
  })

  it('applies globally rather than per group — there is no group id involved at all', () => {
    setGroupViewPreferences({ showLentBorrowedStatus: false })
    // Same call signature, same result, regardless of which group's page
    // happens to be asking — the whole point of this preference.
    expect(getGroupViewPreferences().showLentBorrowedStatus).toBe(false)
  })

  it('persists the sticky-filters toggle independently of the others', () => {
    setGroupViewPreferences({ stickyFilters: true })
    expect(getGroupViewPreferences()).toEqual({ ...BASE_DEFAULTS, stickyFilters: true })
  })

  it('persists the balance-line highlighting toggle independently of the others', () => {
    setGroupViewPreferences({ highlightFullBalanceLine: false })
    expect(getGroupViewPreferences()).toEqual({ ...BASE_DEFAULTS, highlightFullBalanceLine: false })
  })

  it('persists the payment-form layout independently of the others', () => {
    setGroupViewPreferences({ paymentFormLayout: 'avatars' })
    expect(getGroupViewPreferences()).toEqual({ ...BASE_DEFAULTS, paymentFormLayout: 'avatars' })
  })
})

describe("bills you're not in", () => {
  it('show a dash on a device that saved other preferences before this one existed', () => {
    localStorage.setItem('spesa-group-view-preferences', JSON.stringify({ stickyFilters: true }))
    expect(getGroupViewPreferences()).toEqual({ ...BASE_DEFAULTS, stickyFilters: true })
  })
})
