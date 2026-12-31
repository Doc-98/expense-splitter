// @vitest-environment node
// Header icon buttons (.icon-btn: back arrow, Search/Share/Stats/Settings)
// draw a 32×32 box but take taps on a 44×44 area: an invisible ::after
// centred on them (buttons.css "Touch targets"). getBoundingClientRect()
// only sees the 32px box, so a layout check reads them as too small; this
// guards the real rule instead. The header's gap has to leave room for two
// neighbours' extra 6px each, or their tap areas would overlap.
import { describe, it, expect } from 'vitest'
import { readStylesheet } from '../testing/readStylesheet'

const css = readStylesheet().replace(/\/\*[\s\S]*?\*\//g, '')

function ruleFor(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?<=^|[},])\\s*(?:[^{}]*,\\s*)?${escaped}\\s*(?:,[^{}]*)?\\{([^}]*)\\}`, 'g')
  return [...css.matchAll(re)].map((m) => m[1]).join(';')
}

describe('icon button touch targets', () => {
  it('give .icon-btn a 44×44 ::after tap area', () => {
    expect(ruleFor('.icon-btn')).toMatch(/position:\s*relative/)
    const after = ruleFor('.icon-btn::after')
    expect(after).toMatch(/content:\s*''/)
    expect(after).toMatch(/position:\s*absolute/)
    expect(after).toMatch(/width:\s*max\(100%,\s*44px\)/)
    expect(after).toMatch(/height:\s*max\(100%,\s*44px\)/)
  })

  it('give the header\'s Spesa wordmark link a 44×44 ::after tap area', () => {
    // 51×37 as drawn (the name over the version line): too short on its own.
    expect(ruleFor('.app-header-brand')).toMatch(/position:\s*relative/)
    const after = ruleFor('.app-header-brand::after')
    expect(after).toMatch(/width:\s*max\(100%,\s*44px\)/)
    expect(after).toMatch(/height:\s*max\(100%,\s*44px\)/)
  })

  it('space header icons far enough apart that their tap areas never overlap', () => {
    const gapVar = ruleFor('.page-header').match(/gap:\s*var\(--([\w-]+)\)/)?.[1]
    const gap = parseFloat(css.match(new RegExp(`--${gapVar}:\\s*([\\d.]+)px`))?.[1])
    // 32px button (20px icon + 6px padding each side) → 6px of ::after past each edge.
    expect(gap).toBeGreaterThanOrEqual(2 * ((44 - 32) / 2))
  })

  it('keeps selects, section names, and empty-state buttons at >= 44px', () => {
    expect(ruleFor('select')).toMatch(/min-height:\s*44px/)
    expect(ruleFor('.set-strip > button')).toMatch(/height:\s*44px/)
    expect(ruleFor('.empty-card-action .btn-primary')).toMatch(/min-height:\s*44px/)
  })

  it('keeps everything to tap in the settings pages at >= 44px', () => {
    const heightOf = (sel) => Number(ruleFor(sel).match(/(?:min-)?height:\s*(\d+)px/)?.[1])
    for (const sel of ['.set-line', '.set-seg > button', '.set-chip', '.set-field-save', '.set-small', '.set-main', '.set-hold'])
      expect(heightOf(sel), sel).toBeGreaterThanOrEqual(44)
  })

  it('keeps the dots under the stats figure, and the link that undoes a touch on it, at 44px', () => {
    expect(ruleFor('.stage-dots button')).toMatch(/width:\s*44px/)
    expect(ruleFor('.stage-dots button')).toMatch(/height:\s*44px/)
    expect(ruleFor('.stats-back')).toMatch(/min-height:\s*44px/)
  })

  it('lays chips out in a row, so their text stays centred in the 44px height', () => {
    // .buyer-chip is a <label>, which base.css stacks in a column.
    expect(ruleFor('.buyer-chip')).toMatch(/flex-direction:\s*row/)
    expect(ruleFor('.buyer-chip')).toMatch(/align-items:\s*center/)
  })

  it('keeps menu buttons, item controls, chips, and primary/secondary buttons at >= 44px', () => {
    for (const sel of ['.bill-menu-btn', '.row-menu-btn', '.item-remove-btn']) {
      expect(ruleFor(sel)).toMatch(/position:\s*relative/)
      const after = ruleFor(`${sel}::after`)
      expect(after).toMatch(/width:\s*max\(100%,\s*44px\)/)
      expect(after).toMatch(/height:\s*max\(100%,\s*44px\)/)
    }
    expect(ruleFor('.item-editable')).toMatch(/position:\s*relative/)
    expect(ruleFor('.item-editable::after')).toMatch(/height:\s*max\(100%,\s*44px\)/)
    for (const sel of [
      '.btn-primary',
      '.dropdown-item',
      '.buyer-chip',
      '.mark-paid-btn',
      '.settle-actions .btn-primary',
      '.guide-group-tab',
      '.bank-tx-card-include',
    ]) {
      expect(ruleFor(sel)).toMatch(/min-height:\s*44px/)
    }
    for (const sel of [
      'input[type="text"]',
      'input[type="email"]',
      'input[type="password"]',
      'input[type="date"]',
      'input[type="time"]',
      'input:not([type])',
    ]) {
      expect(ruleFor(sel)).toMatch(/min-height:\s*44px/)
    }
    expect(ruleFor('.tab')).toMatch(/min-width:\s*44px/)
  })

  it('keeps .bill-row-shell .card-list-item positioned so offline swipe-delete never covers row text', () => {
    expect(ruleFor('.bill-row-shell .card-list-item')).toMatch(/position:\s*relative/)
  })
})
