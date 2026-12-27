import { useCallback, useMemo, useState } from 'react'
import { comparePeriods, comparisonTone, describeComparison } from './periodComparison'
import { amountOf, buildSpendingViews, columnName, dayName, periodInWords, twinOf } from './spendingViews'
import { getPeriodRange } from './timeRange'
import { viewOf } from './useStageTurn'

const NONE = []
export const RING = 0
export const COLUMNS = 1
export const LINE = 2

// Everything Your stats and Group stats share about the figure at the top
// and the categories under it: which of the three views is up, which
// categories are picked, which day or month is being read, and what all of
// that says. Returns `stage` for SpendingStage and `list` for CategoryList.
//
// `daily` is the days behind it (see spendingViews.js); `rows` the period's
// categories, biggest first; `known` every category there is, so that one
// keeps its name and colour in a period without it. Picked categories stay
// picked from one period to the next, and are let go of with `scope` (the
// currency), where they'd mean something else.
export function useSpendingStage({ daily, granularity, offset, scope = '', rows, known, total, label, whole, comparison, before, format }) {
  const [turns, setTurns] = useState(0)
  const [picks, setPicks] = useState({ scope, keys: NONE })
  const [read, setRead] = useState(null)

  const views = useMemo(() => buildSpendingViews(daily, { granularity, offset }), [daily, granularity, offset])
  const view = viewOf(turns)
  const picked = picks.scope === scope ? picks.keys : NONE
  // A point belongs to the picture it was touched in: another period, view
  // or currency starts without one.
  const place = [scope, granularity, offset, turns].join(' ')
  const last = view === COLUMNS ? views.lastColumn : views.line.length - 1
  const point = view !== RING && read?.place === place ? Math.min(read.index, last) : null

  // The list's order everywhere: clockwise in the ring, from the bottom up
  // in a column. What the period has nothing of comes last.
  const order = useMemo(() => {
    const listed = new Set(rows.map((r) => r.key))
    return [...rows, ...known.filter((c) => !listed.has(c.key)).map((c) => ({ ...c, amount: 0 }))]
  }, [rows, known])
  // Less than the total when a group you left has no categories saved, more
  // when a refund took some off it.
  const ringWhole = Math.max(total, rows.reduce((sum, r) => sum + Math.max(0, r.amount), 0))

  const onPick = useCallback(
    (key) =>
      setPicks((was) => {
        const keys = was.scope === scope ? was.keys : NONE
        if (key === null) return { scope, keys: NONE }
        return { scope, keys: keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key] }
      }),
    [scope]
  )
  const onRead = (index) => setRead(index === null ? null : { place, index })

  const pickedName =
    picked.length === 1 ? (order.find((c) => c.key === picked[0])?.name ?? 'Uncategorized') : `${picked.length} categories`
  const periodPoint = { total, categories: Object.fromEntries(rows.map((r) => [r.key, r.amount])) }
  const amount = amountOf(periodPoint, picked)
  // Nothing where a refund makes it more than the whole ("200% of December").
  const share = (part, of, what) =>
    part > of + 0.005 ? '' : `${of > 0 ? Math.round((Math.max(0, part) / of) * 100) : 0}% of ${what}`

  const inWords = periodInWords(granularity, offset)

  let middle
  let list = { rows, caption: before && rows.length > 0 ? `compared with ${before}` : '', before }
  if (view === LINE) {
    const at = point ?? last
    const here = views.line[at]
    const twin = twinOf(views, at)
    const longSpan = !views.byDay
    const spent = amountOf(here, picked)
    const { changeAmount } = comparePeriods(spent, twin ? amountOf(twin, picked) : 0)
    const by = dayName(here.date, granularity === 'all')
    const twinBy = twin && dayName(twin.date, longSpan)
    middle = {
      name: `${picked.length === 0 ? label : pickedName} by ${by}`,
      amount: spent,
      note: !twin
        ? ''
        : changeAmount === 0
          ? `The same as by ${twinBy}`
          : `${format(Math.abs(changeAmount))} ${changeAmount > 0 ? 'more' : 'less'} than by ${twinBy}`,
      tone: !twin || changeAmount === 0 ? 'muted' : changeAmount > 0 ? 'balance-negative' : 'balance-positive',
    }
    list = {
      rows: rows.map((r) => {
        const now = here.categories[r.key] || 0
        return { ...r, amount: now, comparison: twin ? comparePeriods(now, twin.categories[r.key] || 0) : null }
      }),
      caption: rows.length === 0 ? '' : twin ? `compared with ${twinBy}` : `by ${dayName(here.date, longSpan)}`,
      before: twinBy ?? '',
    }
  } else if (view === COLUMNS && point !== null) {
    const column = views.columns[point]
    const name = columnName(views, column)
    const spent = amountOf(column, picked)
    const whatOf = picked.length === 0 ? inWords : format(amount)
    middle = {
      name: picked.length === 0 ? name : `${pickedName}, ${name}`,
      amount: spent,
      note: spent === 0 ? 'Nothing spent' : spent > 0 && amount > 0 ? share(spent, amount, whatOf) : '',
      tone: 'muted',
    }
    list = {
      rows: rows.map((r) => ({ ...r, amount: column.categories[r.key] || 0, comparison: null })),
      caption: rows.length === 0 ? '' : `${views.byDay ? 'on' : 'in'} ${name}`,
      before: '',
    }
  } else if (picked.length > 0) {
    middle = { name: pickedName, amount, note: ringWhole > total + 0.005 ? '' : share(amount, total, whole), tone: 'muted' }
  } else {
    middle = {
      name: label,
      amount: total,
      note: comparison ? describeComparison(comparison, before) : '',
      tone: comparison ? comparisonTone(comparison) : '',
    }
  }

  // One step back at a time: the point first, then the categories.
  let clear = null
  if (point !== null) {
    const everything = { week: 'the whole week', all: 'all time' }[granularity] ?? `all of ${inWords}`
    clear = { label: `Show ${everything}`, onClear: () => onRead(null) }
  } else if (picked.length > 0) {
    clear = { label: 'Show every category', onClear: () => onPick(null) }
  }

  const nowName =
    granularity === 'week' ? (offset === 0 ? 'This week' : getPeriodRange('week', offset).label) : granularity === 'all' ? 'All time' : inWords

  return {
    stage: { turns, onTurn: setTurns, view, views, order, ringWhole, picked, point, last, onPick, onRead, clear, middle, label, nowName, before },
    list: { ...list, picked, onPick, clear },
  }
}
