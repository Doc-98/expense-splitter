// What each named amount last showed (RollingAmount.jsx), so a figure that
// changed while its page was closed (a bill saved, a debt paid) rolls on
// from there when the page comes back. Memory only, and wiped at sign-out.
const lastShown = new Map()

export const lastShownAmount = (name) => lastShown.get(name)
export const rememberAmount = (name, text) => lastShown.set(name, text)
export const clearRollingAmounts = () => lastShown.clear()

// What to roll from to reach `to`: the digits of `from` in the shape of `to`,
// so every digit has a place to turn.
export function rollFrom(from, to) {
  const digits = from.replace(/\D/g, '').split('')
  return Array.from(to)
    .reverse()
    .map((character) => (/\d/.test(character) ? (digits.pop() ?? '0') : character))
    .reverse()
    .join('')
}
