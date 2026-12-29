import { toDateInputValue } from './billDate'

// Days as the date wheel and the bill page say them. A day is the
// "YYYY-MM-DD" of a date field.

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export function toDay(value) {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const today = () => toDateInputValue(new Date())
export const addDays = (value, n) => {
  const day = toDay(value)
  day.setDate(day.getDate() + n)
  return toDateInputValue(day)
}

// "23 Dec", with the year once it's another one.
export function shortDay(value) {
  const day = toDay(value)
  const year = day.getFullYear() === new Date().getFullYear() ? '' : ` ${day.getFullYear()}`
  return `${day.getDate()} ${MONTHS[day.getMonth()].slice(0, 3)}${year}`
}

// "Today", "Yesterday", "Sat 26 Dec".
export function dayName(value) {
  if (value === today()) return 'Today'
  if (value === addDays(today(), -1)) return 'Yesterday'
  return `${WEEKDAYS[toDay(value).getDay()]} ${shortDay(value)}`
}

// Every day from 60 back to today, further back when the one chosen is. One
// ahead of today is only there when it's already the bill's.
export function wheelDays(chosen, back = 60) {
  const now = today()
  const first = [addDays(now, -back), chosen].sort()[0]
  const days = []
  for (let day = first; day <= now; day = addDays(day, 1)) days.push(day)
  return chosen > now ? [...days, chosen] : days
}

// Six weeks from the Monday on or before the 1st, so the sheet keeps its
// height. Days of the months around it are null.
export function monthGrid(year, month) {
  const lead = (new Date(year, month, 1).getDay() + 6) % 7
  return Array.from({ length: 42 }, (_, i) => {
    const day = new Date(year, month, 1 - lead + i)
    return day.getMonth() === month ? toDateInputValue(day) : null
  })
}
