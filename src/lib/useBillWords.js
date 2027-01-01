import { useMemo } from 'react'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { formatMonthLabel, formatShortDate, toDateInputValue } from './billDate'
import { listNames } from './listNames'

// How the bills on the Categorize page (receipts.js) are put into words, for
// whoever's reading: "You paid, for Marta and Luca".
export function useBillWords(members) {
  const { user } = useAuth()
  const { format, code, symbol } = useCurrency()
  return useMemo(() => {
    const byId = new Map(members.map((m) => [m.id, m]))
    const here = members.filter((m) => m.active)
    const isMe = (id) => Boolean(user?.id) && byId.get(id)?.userId === user.id
    // The reader first, then as everywhere: in the list's own order.
    const people = (ids, you) => {
      const names = [...ids].sort((a, b) => isMe(b) - isMe(a)).map((id) => (isMe(id) ? you : byId.get(id)?.name || 'Someone'))
      return listNames(names)
    }
    const payer = (bill) => (bill.paidBy.length > 0 ? people(bill.paidBy, 'You') : 'Nobody')
    const sharers = ({ sharedBy }) =>
      here.length > 2 && here.every((m) => sharedBy.includes(m.id)) ? 'everyone' : people(sharedBy, 'you')
    return {
      payer,
      people: (bill) =>
        here.length > 1 && bill.sharedBy.length > 0 ? `${payer(bill)} paid, for ${sharers(bill)}` : `${payer(bill)} paid`,
      date: (bill) => formatShortDate(bill.at),
      amount: (bill) => format(bill.total),
      format,
      month: (at) => formatMonthLabel(toDateInputValue(at).slice(0, 7)),
      currency: { code, symbol },
    }
  }, [members, user?.id, format, code, symbol])
}
