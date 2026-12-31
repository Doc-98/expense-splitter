import { formatShortDate, toDateInputValue } from './billDate'
import { groupItemsByDate } from './dateGroups'
import { today } from './dayWords'
import { roundCents } from './money'

// What History adds up, from a group's payments, newest first.

export const isBetween = (payment, id) => payment.from_member === id || payment.to_member === id

// What `me` got and gave in these payments. The others' own don't count.
export function paymentTotals(payments, me) {
  let received = 0
  let paid = 0
  for (const p of payments) {
    if (p.to_member === me) received += roundCents(p.amount)
    if (p.from_member === me) paid += roundCents(p.amount)
  }
  return { received: received / 100, paid: paid / 100 }
}

// One entry per month: { key, label, payments }.
export function paymentsByMonth(payments) {
  return groupItemsByDate(payments).map(({ key, label, days }) => ({ key, label, payments: days.flatMap((d) => d.items) }))
}

// As many whole months as it takes to show `count` payments that `match`, so
// a month's own totals always say what's under them.
export function monthsShowing(months, count, match = () => true) {
  let seen = 0
  const shown = []
  for (const month of months) {
    if (seen >= count) break
    seen += month.payments.filter(match).length
    shown.push(month)
  }
  return shown
}

const dateOf = (payment) => new Date(payment.created_at)
const thisYear = (date, now) => date.getFullYear() === now.getFullYear()

// "18 Dec"
export const paymentDay = (payment) => dateOf(payment).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

// "October", or "October 2025" in another year
export function monthOf(payment, now = new Date()) {
  const date = dateOf(payment)
  return date.toLocaleDateString(undefined, { month: 'long', ...(!thisYear(date, now) && { year: 'numeric' }) })
}

// "12 Oct", or "12 Oct 2025" in another year
export function dayOf(payment, now = new Date()) {
  const date = dateOf(payment)
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(!thisYear(date, now) && { year: 'numeric' }) })
}

// "Recorded by Luca, 18 Dec at 09:15". Whoever recorded it is an account, not
// a member, and may be gone.
export function recordedText(payment, members, myUserId) {
  const by = payment.created_by
  const name = by && (by === myUserId ? 'you' : members.find((m) => m.userId === by)?.name)
  const time = dateOf(payment).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return `Recorded${name ? ` by ${name}` : ''}, ${paymentDay(payment)} at ${time}`
}

// "Was a bill called “Debt”. You turned it into a payment today."
export function turnedText({ title, turned_at: at, turned_by: by }, members, myUserId) {
  const name = by && (by === myUserId ? 'You' : members.find((m) => m.userId === by)?.name)
  const when = toDateInputValue(at) === today() ? 'today' : `on ${formatShortDate(at)}`
  return `Was a bill called “${title}”. ${name || 'Somebody'} turned it into a payment ${when}.`
}

// Puts a payment being undone back in its place while it leaves the page: a
// refresh may already have dropped it from the list.
export function withLeaving(payments, leaving) {
  if (!leaving || payments.some((p) => p.id === leaving.id)) return payments
  const at = payments.findIndex((p) => dateOf(p) - dateOf(leaving) < 0 || (p.created_at === leaving.created_at && p.id > leaving.id))
  return at === -1 ? [...payments, leaving] : [...payments.slice(0, at), leaving, ...payments.slice(at)]
}
