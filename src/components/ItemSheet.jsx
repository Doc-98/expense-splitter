import { useRef, useState } from 'react'
import { useCurrency } from '../context/CurrencyContext'
import { categoryColor } from '../lib/categoryPalette'
import { useDoubleTap } from '../lib/doubleTap'
import { itemFieldPatch } from '../lib/itemMath'
import { keptName, printedDiffers, printedNameBack } from '../lib/itemNames'
import { round2 } from '../lib/money'
import { AMOUNT_INPUT_PATTERN, parseAmount, parseNumber } from '../lib/parseNumber'
import { facesPerRow, sharersLine } from '../lib/splitWords'
import AvatarGlyph from './AvatarGlyph'
import Drawer from './Drawer'
import { MinusIcon, PlusIcon } from './icons'

const sameIds = (a, b) => a.length === b.length && a.every((id) => b.includes(id))
const asText = (amount) => (amount == null ? '' : Number(amount).toFixed(2))

// One place for an item: what it is, what it costs, its category and who
// shares it. A new one and one already listed open the same sheet.
//
// `item` is null for a new one. `people`: who can share it, or empty in the
// Personal space. `startWith`: who shares a new one, to begin with. `tally`
// is said over a new one ("3 listed · €12.40").
//
// `onSave(changes)` gets only what changed for one already listed, in the
// item's own fields plus `buyerIds`; everything for a new one.
export default function ItemSheet({
  item = null,
  people,
  startWith = [],
  myId,
  nameOf,
  categories,
  billCategoryId,
  tally,
  onSave,
  onRemove,
  onClose,
}) {
  const { format, symbol } = useCurrency()
  const tap = useDoubleTap()
  const nameRef = useRef(null)
  const removingRef = useRef(false)
  const before = item?.item_shares.map((s) => s.member_id) ?? startWith
  const [name, setName] = useState(item?.name ?? '')
  const [price, setPrice] = useState(item ? asText(item.unit_price) : '')
  const [quantity, setQuantity] = useState(String(Number(item?.quantity) || 1))
  const [categoryId, setCategoryId] = useState(item?.category_id ?? null)
  const [buyerIds, setBuyerIds] = useState(before)

  const count = parseNumber(quantity)
  const each = price.trim() ? parseAmount(price) : NaN
  const countOk = Number.isFinite(count) && count > 0
  // As they were until touched: three for a euro are 0.33 each, and still a euro.
  const sameMoney = item && price === asText(item.unit_price) && count === (Number(item.quantity) || 1)
  const total = sameMoney ? Number(item.total_price) : Number.isFinite(each) && countOk ? round2(each * count) : NaN
  const everyone = people.map((p) => p.id)
  const shared = people.length > 0
  const ready = name.trim() && Number.isFinite(total) && (!shared || buyerIds.length > 0)
  const shownCategoryId = categoryId || billCategoryId

  // Uneven shares (an imported bill's) stay as they are while the people do.
  const keepsShares = item && sameIds(before, buyerIds)
  const weightOf = (id) => (keepsShares ? Number(item.item_shares.find((s) => s.member_id === id)?.shares) || 0 : 1)
  const weights = buyerIds.reduce((sum, id) => sum + weightOf(id), 0)
  const partOf = (id) => (weights ? round2((total * weightOf(id)) / weights) : 0)
  const uneven = keepsShares && buyerIds.some((id) => weightOf(id) !== weightOf(buyerIds[0]))

  function changes() {
    const patch = {}
    if (!item || name.trim() !== item.name) Object.assign(patch, itemFieldPatch(item ?? {}, 'name', name.trim()))
    // An AI's suggestion, seen here and left as it is.
    else if (item.name_suggested) Object.assign(patch, keptName())
    if (!sameMoney) Object.assign(patch, { unit_price: round2(each), quantity: count, total_price: total })
    if (!item || (item.category_id ?? null) !== categoryId) patch.category_id = categoryId
    if (!item || !keepsShares) patch.buyerIds = buyerIds
    return patch
  }

  function addAnother() {
    if (!ready) return
    onSave(changes())
    setName('')
    setPrice('')
    setQuantity('1')
    nameRef.current.focus()
  }

  function step(by) {
    const from = countOk ? count : 1
    // From 0.75 kg, on to the whole numbers around it.
    const next = by > 0 ? Math.floor(from) + 1 : Math.ceil(from) - 1
    setQuantity(String(Math.max(1, next)))
  }

  const toggle = (id) => setBuyerIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))

  return (
    <Drawer
      title={item ? 'Edit item' : 'New item'}
      className="item-sheet"
      // Its row goes once the sheet is out of the way.
      onClose={() => {
        if (removingRef.current) onRemove()
        onClose()
      }}
      returnTo={() => document.querySelector('.new-bill .fab:not(.fab-small), .bill-fab')}
      aside={
        !item &&
        tally && (
          <span className="item-sheet-tally" role="status">
            {tally}
          </span>
        )
      }
    >
      {(close) => {
        const save = () => {
          if (!ready) return
          const changed = changes()
          if (Object.keys(changed).length) onSave(changed)
          close()
        }
        const onEnter = (e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          if (item) save()
          else addAnother()
        }
        return (
          <>
            {item && (
              <button
                type="button"
                className="btn-link item-sheet-remove"
                onClick={() => {
                  removingRef.current = true
                  close()
                }}
              >
                Remove
              </button>
            )}
            <input
              ref={nameRef}
              type="text"
              className="item-sheet-name"
              aria-label="Item"
              placeholder="What is it?"
              value={name}
              data-autofocus={item ? undefined : ''}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={onEnter}
            />
            {item && printedDiffers(item) && (
              <div className="item-sheet-printed">
                <p>
                  On the receipt: <span className="mono">{item.printed_name}</span>
                </p>
                {name.trim() !== printedNameBack(item).name && (
                  <button type="button" className="btn-link" onClick={() => setName(printedNameBack(item).name)}>
                    Use the printed name
                  </button>
                )}
              </div>
            )}
            <div className="item-sheet-price">
              <span className="mono" aria-hidden="true">
                {symbol}
              </span>
              <input
                type="text"
                className="mono"
                inputMode="decimal"
                pattern={AMOUNT_INPUT_PATTERN}
                aria-label="Price"
                placeholder="0.00"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                onKeyDown={onEnter}
              />
              <button type="button" className="icon-btn" aria-label="One fewer" disabled={countOk && count <= 1} onClick={() => step(-1)}>
                <MinusIcon size={18} />
              </button>
              <label className="mono item-sheet-quantity">
                <span aria-hidden="true">×</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Quantity"
                  value={quantity}
                  style={{ width: `${Math.max(quantity.length, 1)}ch` }}
                  onChange={(e) => setQuantity(e.target.value)}
                  onKeyDown={onEnter}
                />
              </label>
              <button type="button" className="icon-btn" aria-label="One more" onClick={() => step(1)}>
                <PlusIcon size={18} />
              </button>
            </div>
            {count !== 1 && Number.isFinite(total) && (
              <p className="item-sheet-total" role="status">
                {format(total)} in all
              </p>
            )}
            {categories.length > 0 && (
              <div className="item-sheet-categories" role="group" aria-label="Category">
                {categories.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={shownCategoryId === c.id}
                    // The bill's own, or the same one again: back to the bill's.
                    onClick={() => setCategoryId([billCategoryId, categoryId].includes(c.id) ? null : c.id)}
                  >
                    <span className="category-dot" style={{ background: categoryColor(c.color) }} />
                    {c.name}
                  </button>
                ))}
              </div>
            )}
            {shared && (
              <>
                <div className="item-sheet-who">
                  <span role="status">
                    {sharersLine(buyerIds, everyone, nameOf, myId)}
                    {uneven && ', unevenly'}
                  </span>
                  <button type="button" aria-pressed={sameIds(buyerIds, everyone)} onClick={() => setBuyerIds(everyone)}>
                    Everyone
                  </button>
                  {myId && (
                    <button type="button" aria-pressed={sameIds(buyerIds, [myId])} onClick={() => setBuyerIds([myId])}>
                      Just me
                    </button>
                  )}
                </div>
                <div className="item-sheet-people" style={{ '--per-row': facesPerRow(people.length) }}>
                  {people.map((p) => {
                    const on = buyerIds.includes(p.id)
                    const part = on && Number.isFinite(total) ? format(partOf(p.id)) : ''
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={on}
                        aria-label={`${nameOf(p.id)}, ${on ? part || 'shares it' : 'not sharing it'}`}
                        onClick={() => tap(p.id, () => toggle(p.id), () => setBuyerIds([p.id]))}
                      >
                        <span className={`face ${on ? 'is-on' : ''} ${p.active === false ? 'is-former' : ''}`}>
                          <AvatarGlyph iconId={p.avatarIcon} name={p.name} size={18} />
                        </span>
                        <span className="item-sheet-person">{nameOf(p.id)}</span>
                        <span className="item-sheet-part mono">{part}</span>
                      </button>
                    )
                  })}
                </div>
              </>
            )}
            {item ? (
              <button type="button" className="btn-primary drawer-done" disabled={!ready} onClick={save}>
                Done
              </button>
            ) : (
              <div className="drawer-actions">
                <button type="button" className="btn-secondary" disabled={!ready} onClick={addAnother}>
                  Add another
                </button>
                <button type="button" className="btn-primary" disabled={!ready} onClick={save}>
                  {Number.isFinite(total) ? `Add · ${format(total)}` : 'Add'}
                </button>
              </div>
            )}
          </>
        )
      }}
    </Drawer>
  )
}
