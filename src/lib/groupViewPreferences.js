// Deliberately plain localStorage, not synced via Supabase — same
// reasoning as statsPreferences.js: a per-device "how I like a group page
// to look" preference, not data that needs to follow you to another
// device. One flat, global choice per preference — not per-group —
// since disliking a display element here is a style preference, not a
// per-group judgment call; a per-group toggle would just mean turning it
// off again in every group you open instead of once, for no real benefit.
const STORAGE_KEY = 'spesa-group-view-preferences'

const DEFAULTS = {
  // The "this week / this month" totals at the bottom of a group page.
  showQuickStats: true,
  // A bill row's own "You lent …" / "You borrowed …" / "You are not
  // involved" line — already hidden in the Personal space regardless
  // (see GroupBillList.jsx), since it never says anything there a personal
  // user doesn't already know.
  showLentBorrowedStatus: true,
  // What a bill you're not part of (you didn't pay for it and aren't
  // sharing it) shows where its amount would be: 'dash' a grey "–", so the
  // list can be skimmed for the bills that are yours, or 'amount' its total
  // in the same grey. Not tied to the toggle above: with that line off, the
  // dash still shows on its own.
  uninvolvedBillDisplay: 'dash',
  // Off by default — the existing "opening a bill clears your filters"
  // behavior is what every group page has always done, so this stays
  // opt-in rather than changing that out from under anyone who never
  // asked for it. When on, GroupView.jsx keeps its search box and filters
  // exactly as they were across navigating to a bill and back (see
  // groupFilterState.js) instead of resetting them the moment the page
  // remounts.
  stickyFilters: false,
  // The "Split with" avatar circles — BillDetails.jsx's own default-split row
  // plus each item's in ItemRow.jsx. 'small' is the size these launched
  // at (see AVATAR_SIZE_SPECS below); global rather than per-bill/per-item,
  // same reasoning as the toggles above.
  avatarSize: 'small',
  // GroupBalanceSummary.jsx's "You owe X" / "X owes You" balance lines, right
  // under the group title — true colors the whole line red/green (You
  // owe/You're owed), false leaves the line in the ordinary text color
  // and colors only the amount. Renamed from colorWholeBalanceLine (the
  // name itself, not just the Settings label, since this is recent enough
  // that nobody's really depending on the old key surviving) when this
  // preference moved into Settings > Layout — "color the whole line" read
  // oddly as a toggle label; "highlight" reads more naturally either way
  // it's phrased.
  highlightFullBalanceLine: true,
  // Your net balance in a group (what you're owed minus what you owe),
  // shown once there are two or more debts to add up: 'top' a line above
  // them, 'total' under a thin rule below them, 'note' a small grey line
  // below them, 'off' not at all. See NetBalanceLine.jsx.
  netBalanceStyle: 'top',
  // RecordPayment.jsx's own "Who paid"/"Paid to" fields — 'dropdowns'
  // (today's plain <select> pickers) or 'avatars' (tap one of each
  // member's own avatar circle, same component BillView's "Split with"
  // row already uses). Both layouts do the exact same thing; this is
  // purely "which one do you personally find faster," same reasoning as
  // every other toggle here.
  paymentFormLayout: 'dropdowns',
  // How a bill's items show their category (BillView.jsx/ItemRow.jsx):
  // 'label' puts the category's name (and dot) on a small line under each
  // item, in receipt order; 'grouped' lists the items under one header
  // per category, with that category's subtotal. Either way a category
  // colour is never shown without its name.
  itemCategoryDisplay: 'label',
}

export const NET_BALANCE_STYLE_OPTIONS = ['top', 'total', 'note', 'off']

export const PAYMENT_FORM_LAYOUT_OPTIONS = ['dropdowns', 'avatars']

export const UNINVOLVED_BILL_DISPLAY_OPTIONS = ['dash', 'amount']

export const ITEM_CATEGORY_DISPLAY_OPTIONS = ['label', 'grouped']

export const AVATAR_SIZE_OPTIONS = ['small', 'medium', 'large']

// What each size actually renders as — the icon's own px (handed straight
// to AvatarGlyph's `size` prop) and the CSS modifier class layered onto
// the base .avatar circle (see styles.css). One lookup table so BillView,
// ItemRow, and the Settings size picker can't drift out of sync on what
// "medium" or "large" means.
const AVATAR_SIZE_SPECS = {
  small: { iconPx: 19, className: '' },
  medium: { iconPx: 22, className: 'avatar-md' },
  large: { iconPx: 25, className: 'avatar-lg' },
}

export function avatarSizeSpec(size) {
  return AVATAR_SIZE_SPECS[size] || AVATAR_SIZE_SPECS.small
}

export function getGroupViewPreferences() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS }
  } catch {
    return { ...DEFAULTS }
  }
}

export function setGroupViewPreferences(partial) {
  const next = { ...getGroupViewPreferences(), ...partial }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Storage blocked or full — the toggle just won't persist across
    // visits, same graceful degradation every other localStorage-backed
    // preference in this app already has.
  }
  return next
}
