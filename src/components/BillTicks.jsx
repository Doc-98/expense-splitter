import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ORDERS, inParts } from '../lib/billCategorization/receipts'
import { CheckIcon, ChevronIcon } from './icons'

// What opens smoothly; the rest of a long list follows once it's open.
const FIRST_ROWS = 14
const REST_MS = 480
// A list with more than this can be unrolled.
const SHORT = 4

const counted = (n) => (n === 1 ? '1 bill' : `${n} bills`)

// The bills of one name to tick some of. Rolled up it's a short window on
// them, or on the ones picked before (`only`). Unrolled (`open`) it's as long
// as there's room for, in order and in parts that are ticked as a whole.
// `words` says things about a bill (useBillWords.js).
export default function BillTicks({ bills, ticks, torn = [], open, only, order, words, onTicks, onOrder }) {
  const listRef = useRef(null)
  const [all, setAll] = useState(false)
  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => setAll(true), REST_MS)
    return () => {
      clearTimeout(timer)
      setAll(false)
    }
  }, [open])
  useLayoutEffect(() => {
    listRef.current.scrollTop = 0
  }, [open, order])

  // The button that unrolled it, or rolled it up, may be gone: on from here.
  const was = useRef(open)
  useEffect(() => {
    if (was.current !== open && document.activeElement === document.body) {
      listRef.current.parentElement.querySelector('button').focus({ preventScroll: true })
    }
    was.current = open
  }, [open])

  const shown = open || !only ? bills : bills.filter((b) => only.includes(b.id))
  const parts = open ? inParts(shown, order, words) : [{ name: '', bills: shown }]
  let room = open && !all ? FIRST_ROWS : Infinity

  const tick = (id) => onTicks(ticks.includes(id) ? ticks.filter((x) => x !== id) : [...ticks, id])
  const tickAll = (ids, isAll) => onTicks(isAll ? ticks.filter((id) => !ids.includes(id)) : [...new Set([...ticks, ...ids])])

  return (
    <div className={`sort-list ${open ? 'is-open' : ''}`}>
      {open && (
        <div className="sort-orders" role="group" aria-label="Put them in order by">
          {ORDERS.map((name) => (
            <button key={name} type="button" aria-pressed={order === name} onClick={() => onOrder(name)}>
              <span>{name}</span>
            </button>
          ))}
        </div>
      )}
      <div className="sort-rows" ref={listRef}>
        {parts.map((part, i) => {
          if (room <= 0) return null
          const rows = part.bills.slice(0, room)
          room -= part.bills.length
          const ids = part.bills.map((b) => b.id)
          const on = ids.filter((id) => ticks.includes(id)).length
          const isAll = on === ids.length
          return (
            <div key={`${i} ${part.name}`} className="sort-part">
              {open && (
                <button
                  type="button"
                  className="sort-part-head"
                  aria-pressed={isAll ? true : on > 0 ? 'mixed' : false}
                  aria-label={`All of ${part.name}, ${counted(ids.length)}`}
                  onClick={() => tickAll(ids, isAll)}
                >
                  <b>{part.name}</b>
                  <span>{on > 0 ? `${on} of ${ids.length}` : counted(ids.length)}</span>
                  <span className="sort-part-all">{isAll ? 'Untick all' : 'Tick all'}</span>
                </button>
              )}
              {rows.map((bill) => {
                const isOn = ticks.includes(bill.id)
                return (
                  <button
                    key={bill.id}
                    type="button"
                    className={`sort-row ${torn.includes(bill.id) ? 'is-torn' : ''}`}
                    aria-pressed={isOn}
                    onClick={() => tick(bill.id)}
                  >
                    <span className="sort-tick" aria-hidden="true">
                      <CheckIcon size={16} />
                    </span>
                    <span className="sort-row-words">
                      <span>{words.date(bill)}</span> <span className="set-sub">{words.people(bill)}</span>
                    </span>{' '}
                    <span className="mono">{words.amount(bill)}</span>
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// On the edge of a list that goes on, to unroll it.
export function Unroll({ bills, open, only, onClick }) {
  if (open || !(bills.length > SHORT || only)) return null
  return (
    <button type="button" className="sort-pull" aria-label={`Unroll all ${bills.length}`} onClick={onClick}>
      <ChevronIcon size={18} />
    </button>
  )
}
