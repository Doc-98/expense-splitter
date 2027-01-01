import { useRef, useState } from 'react'
import { categoryColor } from '../lib/categoryPalette'
import { totalOf } from '../lib/billCategorization/receipts'
import { prefersReducedMotion } from '../lib/reducedMotion'
import BillTicks, { Unroll } from './BillTicks'
import CategoryGrid from './CategoryGrid'
import Drawer from './Drawer'
import RollingAmount from './RollingAmount'
import { Card, Cap, Fold, Words } from './SettingsParts'
import { ChevronIcon } from './icons'

// How long the category that was tapped is seen lit up.
const LIT_MS = 140
const counted = (n, one = 'bill') => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`

function whyText({ own, why, name }) {
  if (own) return 'You chose this'
  if (why?.from === 'splitwise') return `Was ${why.name} on Splitwise`
  return why?.from === 'items' ? "Its items' category" : `As your other ${name} bills`
}

// Everything as it would be saved: what was chosen, what's still without a
// category, and what had an answer already, by category.
export default function SortCheck({ receipts, categories, words, savedSome, disabled, headingRef, onMove }) {
  const [openPile, setOpenPile] = useState(null)
  const [shown, setShown] = useState(null) // the receipt in the drawer, by id
  const all = receipts.reduce((sum, r) => sum + r.bills.length, 0)
  const sizeOf = (list) => list.reduce((sum, r) => sum + r.bills.length, 0)
  const sorted = sizeOf(receipts.filter((r) => r.category))
  const categoryOf = (r) => categories.find((c) => c.id === r.category)

  const chosen = receipts.filter((r) => r.ask && r.category)
  const without = receipts.filter((r) => !r.category)
  const piles = categories
    .map((category) => ({ category, list: receipts.filter((r) => !r.ask && r.category === category.id) }))
    .filter((p) => p.list.length > 0)
  const inDrawer = receipts.find((r) => r.id === shown)

  const line = (r) => (
    <li key={r.id} className="sort-name">
      <Words label={r.name} hint={`${counted(r.bills.length)}, ${words.format(totalOf(r.bills))}`} strong />
      {r.category ? (
        <button
          type="button"
          className="sort-chosen"
          aria-label={`${r.name}, ${counted(r.bills.length)}: ${categoryOf(r).name}. Change`}
          disabled={disabled}
          onClick={() => setShown(r.id)}
        >
          <span className="category-dot" style={{ background: categoryColor(categoryOf(r).color) }} />
          <span>{categoryOf(r).name}</span>
        </button>
      ) : (
        <button type="button" className="btn-secondary" aria-label={`Choose a category for ${r.name}`} disabled={disabled} onClick={() => setShown(r.id)}>
          Choose
        </button>
      )}
    </li>
  )

  return (
    <>
      <p className="sort-count">
        <RollingAmount className="mono" text={sorted.toLocaleString()} /> of {counted(all)} sorted
      </p>
      <div className="import-bar" aria-hidden="true">
        {categories.map((c) => {
          const n = sizeOf(receipts.filter((r) => r.category === c.id))
          return n > 0 && <span key={c.id} style={{ flexGrow: n, background: categoryColor(c.color) }} />
        })}
        {sorted < all && <span style={{ flexGrow: all - sorted }} />}
      </div>
      <p className="muted sort-nothing">{savedSome ? "These aren't saved yet." : 'Nothing is saved yet.'}</p>

      {chosen.length > 0 && (
        <section>
          <Cap>What you chose</Cap>
          <Card as="ul">{chosen.map(line)}</Card>
        </section>
      )}
      {without.length > 0 && (
        <section>
          <Cap>Without a category</Cap>
          <Card as="ul">{without.map(line)}</Card>
        </section>
      )}
      {piles.length > 0 && (
        <section>
          <Cap>Sorted already</Cap>
          <Card as="ul">
            {piles.map(({ category, list }) => {
              const open = openPile === category.id
              const foldId = `sort-pile-${category.id}`
              return (
                <li key={category.id}>
                  <button type="button" className="set-line" aria-expanded={open} aria-controls={foldId} onClick={() => setOpenPile(open ? null : category.id)}>
                    <span className="category-dot" style={{ background: categoryColor(category.color) }} />
                    <Words label={category.name} hint={counted(list.length, 'name')} strong />
                    <span className="mono">{sizeOf(list)}</span>
                    <ChevronIcon size={16} className={`money-turn ${open ? 'is-open' : ''}`} />
                  </button>
                  <Fold open={open} id={foldId}>
                    <ul className="sort-pile">
                      {list.map((r) => (
                        <li key={r.id} className="sort-name">
                          <Words label={r.name} hint={`${counted(r.bills.length)} · ${whyText(r)}`} />
                          <button type="button" className="btn-secondary" aria-label={`Move ${r.name}`} disabled={disabled} onClick={() => setShown(r.id)}>
                            Move
                          </button>
                        </li>
                      ))}
                    </ul>
                  </Fold>
                </li>
              )
            })}
          </Card>
        </section>
      )}

      {inDrawer && (
        <MoveDrawer
          key={inDrawer.id}
          receipt={inDrawer}
          categories={categories}
          words={words}
          returnTo={() => headingRef.current}
          onMove={(ticks, category) => onMove(inDrawer.id, ticks, category)}
          onClose={() => setShown(null)}
        />
      )}
    </>
  )
}

// The bills of one name, all to move or only the ones ticked.
function MoveDrawer({ receipt, categories, words, returnTo, onMove, onClose }) {
  const { name, bills } = receipt
  const [ticks, setTicks] = useState([])
  const [open, setOpen] = useState(false)
  const [only, setOnly] = useState(null)
  const [order, setOrder] = useState('Date')
  const [picked, setPicked] = useState(undefined)
  const intoRef = useRef(undefined)
  const many = ticks.length

  function pick(category, close) {
    if (picked !== undefined) return
    const some = many > 0 && many < bills.length
    // Tapped again, a whole name that was asked about has none again.
    const into = category === receipt.category && receipt.ask && !some ? null : category
    setPicked(category)
    setTimeout(
      () => {
        // The move itself as it closes: this receipt may be gone after it.
        intoRef.current = into
        close()
      },
      prefersReducedMotion() ? 0 : LIT_MS
    )
  }
  function closed() {
    onClose()
    if (intoRef.current !== undefined) onMove(ticks, intoRef.current)
  }
  function rollUp() {
    setOnly(many > 0 ? ticks : null)
    setOpen(false)
  }

  let says = `${counted(bills.length)}, ${words.format(totalOf(bills))}`
  if (bills.length > 1) says += '. Tick some to move only those.'
  if (many > 0) says = `${many} of ${bills.length} ticked: only ${many === 1 ? 'that one moves' : 'those move'}`

  return (
    <Drawer title={name} className={`sort-drawer ${open ? 'is-long' : ''}`} returnTo={returnTo} onClose={closed}>
      {(close) => (
        <>
          <p className="muted" role="status">
            {says}
          </p>
          {bills.length > 1 ? (
            <div className="sort-holds">
              <BillTicks bills={bills} ticks={ticks} open={open} only={only} order={order} words={words} onTicks={setTicks} onOrder={setOrder} />
              <Unroll bills={bills} open={open} only={only} onClick={() => { setOnly(null); setOpen(true) }} />
            </div>
          ) : (
            <ul className="sort-lines">
              <li>
                <span>{words.date(bills[0])}</span> <span>{words.payer(bills[0])} paid</span> <span className="mono">{words.amount(bills[0])}</span>
              </li>
            </ul>
          )}
          <div className="sort-below" data-shut={open || undefined} inert={open}>
            <div>
              <CategoryGrid
                className="sort-grid"
                label={`${name} is`}
                categories={categories}
                value={picked ?? (many > 0 ? null : receipt.category)}
                onPick={(id) => pick(id, close)}
              />
            </div>
          </div>
          {open && (
            <button type="button" className={`drawer-done ${many > 0 ? 'btn-primary' : 'btn-secondary'}`} onClick={rollUp}>
              {many > 0 ? `Choose where ${many === 1 ? 'this one goes' : `these ${many} go`}` : 'Roll it back up'}
            </button>
          )}
        </>
      )}
    </Drawer>
  )
}
