import { createContext, useContext } from 'react'

// The ink that covers the screen for the few moments worth it: a
// bill or a payment saved, a group settled, a page of the month story turned.
//
//   spill({ from, title, amount, caption, onCovered }) spreads ink from
//   `from` ({ x, y } on the screen), calls onCovered once nothing underneath
//   can be seen (the time to change page), shows the words, and pulls back.
//   `stay` ends it there, for a next screen in the ink's own colour, and
//   `tone` picks that colour (.ink.is-… in motion.css).
//   With less motion asked for, onCovered runs straight away and that's all.
//
//   `covering` is true from the start until the ink starts to leave, so a
//   page underneath can hold its own entrance until it can be seen.
//
// The default is for a component rendered on its own (tests): no ink.
export const InkContext = createContext({
  covering: false,
  spill: ({ onCovered } = {}) => onCovered?.(),
})

export const useInk = () => useContext(InkContext)

// Where a button is, for ink that should come out of it.
export function centreOf(element) {
  const box = element?.getBoundingClientRect?.()
  if (!box || (!box.width && !box.height)) return { x: window.innerWidth / 2, y: window.innerHeight / 2 }
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}
