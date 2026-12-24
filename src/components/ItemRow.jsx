import { useRef, useState } from 'react'
import { useCurrency } from '../context/CurrencyContext'
import { parseNumber, parseAmount, AMOUNT_INPUT_PATTERN } from '../lib/parseNumber'
import BuyerPicker from './BuyerPicker'
import InlineEditable from './InlineEditable'
import { NameChoice } from './ItemNames'
import { ChevronIcon, SuggestedIcon, TrashIcon } from './icons'
import { categoryColor } from '../lib/categoryPalette'
import { printedDiffers } from '../lib/itemNames'

// onUpdate(field, value) is called with one of 'name' | 'unit_price' |
// 'quantity' | 'total_price' and the raw new value — useBillItemActions.js's
// updateItemField() is the one place that knows how the other two money
// fields reconcile for each case (see the comment there). This component
// only validates that what was typed is well-formed at all (non-empty
// name, a real number for the money/quantity fields) before handing it up.
//
// Collapsed to a read-only summary by default (name, a qty badge when
// it's not 1, the category underneath, the total) — tap it to expand into the actual
// editable fields plus split-with/category, rather than every item
// permanently showing its full buyer row and category picker whether
// you're touching it or not. `bindSwipe` comes from BillView.jsx's own
// single `useSwipeToDelete()` call (one per list, not one per row — see
// that hook for why) and wires up the swipe-left-to-reveal-delete gesture
// on the collapsed head; the same delete also stays reachable without the
// gesture via the "Remove item" button inside the expanded body, per that
// hook's own reasoning for never making a gesture the only way in.
//
// A scanned item whose name isn't what the receipt says shows the printed text
// inside, with a way back to it. A name an AI suggested is marked until it's
// kept or refused: `onKeepName` and `onPrintedName`.
export default function ItemRow({
  item,
  members,
  categories,
  billCategoryId,
  hideBuyers,
  onToggleBuyer,
  onOnlyBuyer,
  onDelete,
  onCategoryChange,
  onUpdate,
  onKeepName,
  onPrintedName,
  bindSwipe,
  avatarSize,
  showCategory = true,
  disabled = false,
}) {
  const { format } = useCurrency()
  const [open, setOpen] = useState(false)
  const buyerIds = item.item_shares.map((s) => s.member_id)

  // An item with no category of its own inherits the bill's — the label
  // always reflects that *effective* category, not just what's literally
  // set on this one row, so it's an accurate at-a-glance summary either way.
  const effectiveCategoryId = item.category_id || billCategoryId
  const effectiveCategory = categories.find((c) => c.id === effectiveCategoryId)
  const billCategory = categories.find((c) => c.id === billCategoryId)

  // Supabase returns numeric columns as strings, not numbers — every
  // comparison/arithmetic below goes through this rather than the raw
  // item.quantity, same convention used everywhere else in this app.
  const quantity = Number(item.quantity) || 1
  const unassigned = !hideBuyers && buyerIds.length === 0

  const suggested = Boolean(item.name_suggested && item.printed_name)

  function saveName(value) {
    const trimmed = value.trim()
    if (trimmed) onUpdate('name', trimmed)
  }

  // The two money fields go through parseAmount, not plain parseNumber —
  // typing a quick "2,30-1,25" to fix a price by hand is exactly what
  // this row's own inline edit is for (see parseNumber.js for why that's
  // opt-in rather than every numeric field here getting it for free;
  // quantity below deliberately still uses plain parseNumber).
  function saveUnitPrice(value) {
    const price = parseAmount(value)
    if (!Number.isNaN(price)) onUpdate('unit_price', price)
  }

  function saveQuantity(value) {
    const qty = parseNumber(value)
    if (!Number.isNaN(qty) && qty > 0) onUpdate('quantity', qty)
  }

  function saveTotalPrice(value) {
    const total = parseAmount(value)
    if (!Number.isNaN(total)) onUpdate('total_price', total)
  }

  // Deciding on the name takes its buttons away, so back to the row.
  const headRef = useRef(null)
  const decide = (decision) => () => {
    headRef.current?.focus({ preventScroll: true, focusVisible: false })
    decision()
  }

  const swipe = disabled ? { row: {}, deleteButton: { disabled: true } } : bindSwipe(item.id, onDelete)

  return (
    <div className={`item-row ${open ? 'is-open' : ''}`}>
      <div className="item-row-head-shell">
        <button type="button" className="item-row-delete-action" {...swipe.deleteButton}>
          Remove
        </button>
        <button type="button" className="item-row-head" ref={headRef} onClick={() => setOpen((o) => !o)} {...swipe.row}>
          {/* The category's name sits on its own small line under the item
              name, dot included: a colour is never shown without its name
              (phones can't show a tooltip). Off when BillView groups the
              items under category headers instead (Settings > Layout),
              and when the group has no categories at all. */}
          <span className="item-row-main">
            <span className="item-row-name-line">
              <span className={`item-name ${suggested ? 'is-suggested' : ''}`}>{item.name}</span>
              {suggested && (
                <span className="item-name-mark">
                  <SuggestedIcon size={14} />
                  <span className="visually-hidden">Suggested name</span>
                </span>
              )}
              {quantity !== 1 && <span className="item-qty-badge">{quantity}&times;</span>}
            </span>
            {showCategory && categories.length > 0 && (
              <span className="item-row-category">
                {effectiveCategory ? (
                  <>
                    <span className="category-dot" style={{ background: categoryColor(effectiveCategory.color) }} />
                    {effectiveCategory.name}
                  </>
                ) : (
                  <span className="item-row-category-none">No category</span>
                )}
              </span>
            )}
          </span>
          <span className="item-dots" aria-hidden="true" />
          {unassigned && <span className="item-warn-dot" title="No one's assigned yet" />}
          <span className="item-price mono">{format(item.total_price)}</span>
          <ChevronIcon size={16} className="item-row-chevron" />
        </button>
      </div>

      <div className="xwrap">
        <div className="xinner">
          <div className="item-row-body">
            <div className="item-body-row">
              <span className="item-body-label">Item name</span>
              <InlineEditable
                className="item-editable"
                inputClassName="item-editable-input item-name-input"
                value={item.name}
                display={item.name}
                onSave={saveName}
                ariaLabel={`Rename ${item.name}`}
                disabled={disabled}
              />
            </div>
            {(suggested || printedDiffers(item)) && (
              <>
                <div className="item-body-row">
                  <span className="item-body-label">On the receipt</span>
                  <span className="printed-name mono">{item.printed_name}</span>
                </div>
                {suggested ? (
                  <NameChoice item={item} onKeep={decide(onKeepName)} onPrinted={decide(onPrintedName)} disabled={disabled} />
                ) : (
                  <button type="button" className="btn-link item-printed-back" onClick={decide(onPrintedName)} disabled={disabled}>
                    Use the printed name
                  </button>
                )}
              </>
            )}
            {quantity !== 1 && (
              <div className="item-body-row">
                <span className="item-body-label">Unit price</span>
                <InlineEditable
                  className="item-editable mono"
                  inputClassName="item-editable-input item-money-input"
                  inputMode="decimal"
                  pattern={AMOUNT_INPUT_PATTERN}
                  value={String(item.unit_price)}
                  display={format(item.unit_price)}
                  onSave={saveUnitPrice}
                  ariaLabel={`Unit price of ${item.name}`}
                  disabled={disabled}
                />
              </div>
            )}
            <div className="item-body-row">
              <span className="item-body-label">Quantity</span>
              <InlineEditable
                className="item-editable mono"
                inputClassName="item-editable-input item-qty-input"
                inputMode="decimal"
                value={String(item.quantity)}
                display={item.quantity}
                onSave={saveQuantity}
                ariaLabel={`Quantity of ${item.name}`}
                disabled={disabled}
              />
            </div>
            <div className="item-body-row">
              <span className="item-body-label">Total price</span>
              <InlineEditable
                className="item-editable mono"
                inputClassName="item-editable-input item-money-input"
                inputMode="decimal"
                pattern={AMOUNT_INPUT_PATTERN}
                value={String(item.total_price)}
                display={format(item.total_price)}
                onSave={saveTotalPrice}
                ariaLabel={`Total price of ${item.name}`}
                disabled={disabled}
              />
            </div>
            {/* In a personal space there's only ever one member, so "split
                with" has nothing to actually offer — insertItemWithShares
                still assigns every new item to that one person automatically
                (see defaultBuyerIds in BillView.jsx), this is just the
                picker with nothing to pick. */}
            {!hideBuyers && (
              <div className="item-body-row">
                <span className="item-body-label">Split with</span>
                <BuyerPicker
                  members={members}
                  selectedIds={buyerIds}
                  onToggle={onToggleBuyer}
                  onOnly={onOnlyBuyer}
                  avatarSize={avatarSize}
                  disabled={disabled}
                />
              </div>
            )}
            {categories.length > 0 && (
              <div className="item-body-row">
                <span className="item-body-label">Category</span>
                <select value={item.category_id || ''} onChange={(e) => onCategoryChange(e.target.value)} disabled={disabled}>
                  <option value="">{billCategory ? `Same as bill (${billCategory.name})` : 'Same as bill'}</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {unassigned && (
              <p className="item-warning">No one's assigned yet — this item won't be counted in the settle-up.</p>
            )}
            <button
              type="button"
              className="item-remove-btn"
              onClick={onDelete}
              disabled={disabled}
              aria-label="Remove item"
              title="Remove item"
            >
              <TrashIcon size={18} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
