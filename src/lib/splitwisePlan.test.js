// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { parseSplitwiseCsv } from './splitwiseImport'
import { alreadyHere, answered, handedTo, likelyAnswer, makePlan, maybeTwice, toRequest, whoIsWho } from './splitwisePlan'

const HEADER = 'Date,Description,Category,Cost,Currency,Alice,Bob,Carol'
const read = (...rows) => parseSplitwiseCsv([HEADER, ...rows].join('\n'), 'EUR')
const member = (id, name) => ({ id, name })
const IDS = { Alice: 'a', Bob: 'b', Carol: 'c' }
const nothing = { byKey: new Map(), bills: [], payments: [] }
const NOTE = 'Imported from Splitwise (General)'
const sum = (amounts) => Object.values(amounts).reduce((x, y) => x + y, 0)

const plan = (parsed, { found = new Map(), twice = [], answers = {}, also = new Set(), asPayments = new Set() } = {}) =>
  makePlan({ parsed, found, twice, answers, also, asPayments })

describe('what is here already', () => {
  const { entries } = read(
    '2026-03-05,Biscuits,General,9.24,EUR,6.16,-3.08,-3.08',
    '2026-03-05,Biscuits,General,9.24,EUR,6.16,-3.08,-3.08',
    '2026-03-06,Alice paid Bob,Payment,20,EUR,20,-20,0'
  )
  const old = (title, day, total, more) => ({ title, note: NOTE, at: `${day}T00:00:00Z`, payer: 'a', total, ...more })

  it('is nothing in an empty group', () => {
    expect(alreadyHere(entries, nothing).size).toBe(0)
  })

  it('is what an import on record added, by its key', () => {
    const bill = { ...old('Renamed', '2020-01-01', 1), note: null }
    const found = alreadyHere(entries, { ...nothing, bills: [bill], byKey: new Map([[entries[1].key, bill]]) })
    expect([...found]).toEqual([[entries[1].key, bill]])
  })

  it('is what an older import left, each bill standing for one row', () => {
    const found = alreadyHere(entries, { ...nothing, bills: [old('Biscuits ', '2026-03-05', 924)], payments: [{ from: 'a', to: 'b', amount: 2000, at: '2026-03-06T00:00:00+00:00' }] })
    expect([...found.keys()]).toEqual([entries[0].key, entries[2].key])
  })

  it('also when its name or its amount was changed since', () => {
    const found = alreadyHere(entries, { ...nothing, bills: [old('Snacks', '2026-03-05', 924), old('Biscuits', '2026-03-05', 600)] })
    expect(found.size).toBe(2)
  })

  it('is not a bill or payment somebody wrote down by hand', () => {
    const found = alreadyHere(entries, {
      ...nothing,
      bills: [old('Biscuits', '2026-03-05', 924, { note: null })],
      payments: [{ from: 'a', to: 'b', amount: 2000, at: '2026-03-06T18:30:00Z' }],
    })
    expect(found.size).toBe(0)
  })

  it('knows a bill that has been turned into a payment since, and only once', () => {
    const turned = { ...old('Debt', '2026-03-05', 800), from: 'a', to: 'b', amount: 800 }
    const rows = read('2026-03-05,Debt,General,8,EUR,8,-8,0', '2026-03-05,Alice paid Bob,Payment,8,EUR,8,-8,0').entries
    const found = alreadyHere(rows, { ...nothing, bills: [turned], payments: [turned] })
    expect([...found]).toEqual([[rows[0].key, turned]])
  })

  it('knows a payment that has been turned back into a bill', () => {
    const [paid] = read('2026-03-05,Alice paid Bob,Payment,8,EUR,8,-8,0').entries
    const bill = old('Debt', '2026-03-05', 800)
    expect(alreadyHere([paid], { ...nothing, byKey: new Map([[paid.key, bill]]), bills: [bill] }).get(paid.key)).toBe(bill)
  })

  it('knows a settle-up that an older import took for a bill', () => {
    const settle = read('2026-03-05,Settle all balances,General,8,EUR,8,-8,0').entries
    expect(alreadyHere(settle, { ...nothing, bills: [old('Settle all balances', '2026-03-05', 800)] }).size).toBe(1)
  })
})

describe('what may be here twice', () => {
  const { entries } = read(
    '2026-10-12,Plumber,General,87,EUR,43.5,-43.5,0',
    '2026-10-20,Fibre,General,16,EUR,8,-8,0',
    '2026-10-21,Alice paid Bob,Payment,20,EUR,20,-20,0'
  )
  const bill = (title, day, total, payer = 'a') => ({ title, note: null, at: `${day}T10:00:00Z`, payer, total })
  const twice = (here, ids = IDS, found = new Map()) => maybeTwice(entries, ids, { ...nothing, ...here }, found).map((t) => t.entry.title)

  it('is the same thing under a similar name, a few days off or a cent apart', () => {
    expect(twice({ bills: [bill('Plumber kitchen', '2026-10-13', 8700), bill('fibre', '2026-10-17', 1599)] })).toEqual(['Plumber', 'Fibre'])
  })

  it('is not one with another name, payer or amount, or from another week', () => {
    expect(
      twice({ bills: [bill('Theatre', '2026-10-12', 8700), bill('Plumber', '2026-10-12', 8700, 'b'), bill('Plumber', '2026-10-12', 8702), bill('Plumber', '2026-10-20', 8700), bill('Plumber', '2026-10-04', 8700)] })
    ).toEqual([])
  })

  it('does not go by a year or a very short word', () => {
    const [ice] = read('2026-10-18,Skis di 2026,General,64,EUR,32,-32,0').entries
    expect(maybeTwice([ice], IDS, { ...nothing, bills: [bill('Tent di 2026', '2026-10-18', 6400)] }, new Map())).toEqual([])
  })

  it('is a payment between the same two, that way round', () => {
    const pay = (from, to) => ({ from, to, amount: 2000, at: '2026-10-23T12:00:00Z' })
    expect(twice({ payments: [pay('a', 'b')] })).toEqual(['Alice paid Bob'])
    expect(twice({ payments: [pay('b', 'a')] })).toEqual([])
    expect(twice({ payments: [pay('a', 'b')] }, { ...IDS, Bob: null })).toEqual([])
  })

  it('is still the same a whole week before or after', () => {
    expect(twice({ bills: [bill('Plumber', '2026-10-19', 8699)] })).toEqual(['Plumber'])
    expect(twice({ bills: [bill('Plumber', '2026-10-05', 8701)] })).toEqual(['Plumber'])
  })

  it('may be a bill several people paid, or one the file has no payer for', () => {
    expect(twice({ bills: [bill('Plumber', '2026-10-12', 8700, null)] })).toEqual(['Plumber'])
    const [trip] = read('2026-10-12,Siena,General,240,EUR,40,40,-80').entries
    expect(maybeTwice([trip], IDS, { ...nothing, bills: [bill('Siena', '2026-10-12', 24000)] }, new Map())).toHaveLength(1)
  })

  it('is never a payment for a bill, or a bill for a payment', () => {
    expect(twice({ payments: [{ from: 'a', to: 'b', amount: 8700, at: '2026-10-12T10:00:00Z' }], bills: [bill('Alice paid Bob', '2026-10-23', 2000)] })).toEqual([])
  })

  it('can be a payment when the bill was only money handed over', () => {
    const [debt] = read('2026-10-12,Debt,General,20,EUR,20,-20,0').entries
    const against = (amount, entry = debt, day = '2026-10-13') => {
      const paid = { from: 'a', to: 'b', amount, at: `${day}T10:00:00Z` }
      return maybeTwice([entry], IDS, { ...nothing, payments: [paid] }, new Map()).map((t) => t.payment === paid)
    }
    // A cent either way, and a week.
    expect([against(2000), against(2001), against(1999), against(2000, debt, '2026-10-19')]).toEqual([[true], [true], [true], [true]])
    expect([against(2002), against(1998), against(2000, debt, '2026-10-20')]).toEqual([[], [], []])
    const others = read('2026-10-12,Dinner,General,20,EUR,20,-20,0', '2026-10-12,Loan,General,20,EUR,10,-10,0').entries
    expect(others.map((entry) => against(2000, entry))).toEqual([[], []])
  })

  it('counts one of them once, for the nearest day', () => {
    const { entries: two } = read('2026-10-01,Gym,General,30,EUR,15,-15,0', '2026-10-05,Gym,General,30,EUR,15,-15,0')
    const found = maybeTwice(two, IDS, { ...nothing, bills: [bill('Gym', '2026-10-05', 3000)] }, new Map())
    expect(found.map((t) => t.entry.day)).toEqual(['2026-10-05'])
  })

  it('leaves alone what is known to be from the file', () => {
    expect(twice({ bills: [bill('Plumber', '2026-10-12', 8700)] }, IDS, new Map([[entries[0].key, null]]))).toEqual([])
    const linked = bill('Plumber', '2026-10-12', 8700)
    expect(twice({ bills: [linked], byKey: new Map([['other', linked]]) })).toEqual([])
  })
})

describe('who is who', () => {
  const who = (people, ...names) => {
    const members = names.map((name) => member(name, name))
    return whoIsWho(people, members)
  }

  it('goes by the name, whatever its case, accents, emojis or "(removed)"', () => {
    expect(who(['Nicolò Verdi', 'zoe (removed)'], 'nicolo verdi 🌵', 'Zoe (removed) 🎈')).toEqual({ 'Nicolò Verdi': 'nicolo verdi 🌵', 'zoe (removed)': 'Zoe (removed) 🎈' })
  })

  it('knows a first name, with or without the rest, and a short one', () => {
    expect(who(['Luca B.', 'Ale', 'Marta Verdi'], 'Luca', 'Alessandro', 'Marta')).toEqual({ 'Luca B.': 'Luca', Ale: 'Alessandro', 'Marta Verdi': 'Marta' })
  })

  it('does not guess between two, or join two different surnames', () => {
    expect(who(['Ale'], 'Alessandro', 'Alessia')).toEqual({ Ale: null })
    expect(who(['Luca Rossi'], 'Luca Bianchi')).toEqual({ 'Luca Rossi': null })
    expect(who(['Luca A.', 'Luca B.'], 'Luca')).toEqual({ 'Luca A.': null, 'Luca B.': null })
  })

  it('takes the full name first, and gives nobody two names', () => {
    expect(who(['Luca', 'Luca B.'], 'Luca')).toEqual({ Luca: 'Luca', 'Luca B.': null })
  })

  it('makes nothing of names that are only signs', () => {
    expect(who(['?????', 'Bob'], '!!!', 'Bob')).toEqual({ '?????': null, Bob: 'Bob' })
  })

  it('trusts what an earlier import made of a name over what people are called now', () => {
    const { people, entries } = read('2026-03-05,A,General,10,EUR,5,-5,0', '2026-03-06,B,General,10,EUR,5,-5,0', '2026-03-07,Bob paid Alice,Payment,5,EUR,-5,5,0')
    const found = new Map([
      [entries[0].key, { payer: 'x' }],
      [entries[1].key, { payer: 'x' }],
      [entries[2].key, { from: 'y', to: 'x' }],
    ])
    expect(whoIsWho(people, [member('x', '?????'), member('y', 'Alice'), member('z', 'Bob')], found, entries)).toEqual({ Alice: 'x', Bob: 'y' })
  })
})

describe('bills the file is not clear on', () => {
  it('works out an even split, and says it is sure', () => {
    const [trip] = read('2025-06-14,Siena,General,240,EUR,40,40,-80').entries
    expect(likelyAnswer(trip)).toEqual({ paid: { Alice: 12000, Bob: 12000 }, shares: { Alice: 8000, Bob: 8000, Carol: 8000 }, exact: true })
  })

  it('gives an answer that keeps every balance when the split is uneven', () => {
    const entry = { cost: 6113, net: { G: -1191, V: 1746, U: 430, M: -985 } }
    const { paid, shares, exact } = likelyAnswer(entry)
    expect(exact).toBe(false)
    expect(sum(paid)).toBe(6113)
    expect(sum(shares)).toBe(6113)
    for (const name of Object.keys(entry.net)) expect((paid[name] || 0) - (shares[name] || 0)).toBe(entry.net[name])
  })

  it('has nothing to go on when nobody is owed anything', () => {
    expect(likelyAnswer({ cost: 1000, net: {} })).toBeNull()
  })

  it('shares what other people paid evenly between them', () => {
    const [trip] = read('2025-06-14,Siena,General,240,EUR,40,40,-80').entries
    expect(answered(trip, ['Carol'])).toEqual({ paid: { Carol: 24000 }, shares: { Alice: 8000, Bob: 8000, Carol: 8000 } })
    expect(answered(trip, ['Bob', 'Alice'])).toEqual(likelyAnswer(trip))
    expect(answered(trip, [])).toBeNull()
  })

  it('is one person’s own when it changes nobody’s balance', () => {
    expect(answered({ cost: 2200, net: {} }, ['Bob'])).toEqual({ paid: { Bob: 2200 }, shares: { Bob: 2200 } })
  })
})

describe('the plan', () => {
  const parsed = read(
    '2026-03-05,Dinner,Dining out,30,EUR,20,-10,-10',
    '2026-03-06,Bob paid Alice,Payment,10,EUR,-10,10,0',
    '2026-03-07,Siena,General,240,EUR,40,40,-80',
    '2026-03-08,Haircut,General,22,EUR,0,0,0',
    '2026-12-31,Total balance,,,EUR,50,40,-90'
  )
  const [dinner, paid, siena, haircut] = parsed.entries

  it('asks about what is unclear before anything else, with every balance right', () => {
    const p = plan(parsed)
    expect(p.toLookAt).toEqual([siena, haircut])
    expect([p.bills.length, p.payments.length, p.off]).toEqual([1, 1, false])
  })

  it('has it all once that is answered', () => {
    const p = plan(parsed, { answers: { [siena.key]: { who: ['Alice', 'Bob'] }, [haircut.key]: { who: ['Carol'] } } })
    expect([p.bills.length, p.toLookAt.length, p.off, p.reasons]).toEqual([3, 0, false, []])
  })

  it('says whose balance is off, and why', () => {
    const out = plan(parsed, { answers: { [siena.key]: { who: [], out: true }, [haircut.key]: { who: [], out: true } } })
    expect(out.leftOut).toBe(2)
    expect(out.reasons).toEqual([{ entry: siena, out: true }])
    expect(out.balances.filter((b) => b.off).map((b) => [b.name, b.wanted, b.got])).toEqual([
      ['Alice', 5000, 1000],
      ['Bob', 4000, 0],
      ['Carol', -9000, -1000],
    ])
    const others = plan(parsed, { answers: { [siena.key]: { who: ['Carol'] } } })
    expect(others.reasons).toEqual([{ entry: siena, out: undefined }])
    expect(others.off).toBe(true)
  })

  it('leaves alone what is here, and what may be, unless told otherwise', () => {
    const found = new Map([[dinner.key, null]])
    const twice = [{ entry: siena, bill: {} }, { entry: paid, payment: {} }]
    const p = plan(parsed, { found, twice })
    expect([p.bills.length, p.payments.length, p.toLookAt, p.off]).toEqual([0, 0, [haircut], false])
    const all = plan(parsed, { found, twice, also: new Set([siena.key, paid.key]) })
    expect([all.payments.length, all.toLookAt]).toEqual([1, [siena, haircut]])
  })

  it('goes by its own sums when the file has no total, and forgives a few cents', () => {
    expect(plan(read('2026-03-05,Dinner,General,30,EUR,20,-10,-10')).off).toBe(false)
    const total = (alice) => read('2026-03-05,Dinner,General,30,EUR,20,-10,-10', `,Total balance,,,,${alice},-10,-10`)
    expect(plan(total(20.05)).off).toBe(false)
    expect(plan(total(20.06)).off).toBe(true)
  })

  it('only counts on people who are on something new', () => {
    const p = plan(read('2026-03-05,Lent,General,20,EUR,20,-20,0', '2026-03-05,Old,General,20,EUR,0,-20,20'), {})
    expect([...p.used].sort()).toEqual(['Alice', 'Bob', 'Carol'])
    const { entries, ...rest } = read('2026-03-05,Lent,General,20,EUR,20,-20,0', '2026-03-05,Old,General,20,EUR,0,-20,20')
    expect([...plan({ ...rest, entries }, { found: new Map([[entries[1].key, null]]) }).used].sort()).toEqual(['Alice', 'Bob'])
  })
})

describe('the request', () => {
  const parsed = read('2026-03-05,Dinner,Dining out,30,EUR,20,-10,-10', '2026-03-07,Siena,,240,EUR,40,40,-80', '2026-03-09,Bob paid Carol,Payment,10,EUR,0,10,-10')
  const [dinner, siena, paid] = parsed.entries
  const request = toRequest('g', plan(parsed, { answers: { [siena.key]: { who: ['Alice', 'Bob'] } } }), { Alice: 'a', Bob: 'b', Carol: null })
  const [carol] = request.guests

  it('brings somebody new in as a guest', () => {
    expect(request.guests).toEqual([{ id: expect.any(String), name: 'Carol' }])
  })

  it('has one payer, or several with what each paid', () => {
    expect(request.new_bills[0]).toMatchObject({
      key: dinner.key,
      title: 'Dinner',
      note: 'Imported from Splitwise (Dining out)',
      paid_by: 'a',
      payers: [],
      shares: [
        { member_id: 'b', amount: 10 },
        { member_id: carol.id, amount: 10 },
        { member_id: 'a', amount: 10 },
      ],
    })
    expect(request.new_bills[1]).toMatchObject({
      note: 'Imported from Splitwise — Splitwise import: reviewed manually',
      paid_by: null,
      payers: [
        { member_id: 'a', amount: 120 },
        { member_id: 'b', amount: 120 },
      ],
    })
  })

  it('gives each bill the category it comes in with, if any', () => {
    expect(request.new_bills.map((b) => b.category_id)).toEqual([null, null])
    const sorted = toRequest('g', plan(parsed), IDS, (entry) => (entry === dinner ? { id: 'eat' } : null))
    expect(sorted.new_bills.map((b) => b.category_id)).toEqual(['eat'])
  })

  it('dates everything at midday, here', () => {
    const at = new Date(request.new_bills[0].at)
    expect([at.getFullYear(), at.getMonth(), at.getDate(), at.getHours()]).toEqual([2026, 2, 5, 12])
    expect(request.new_payments).toEqual([{ id: expect.any(String), key: paid.key, from_member: 'b', to_member: carol.id, amount: 10, at: new Date(2026, 2, 9, 12).toISOString() }])
  })
})

describe('money, not spending', () => {
  const parsed = read('2026-03-05,Debt,General,30,EUR,30,-30,0', '2026-03-06,Dinner,General,30,EUR,30,-30,0', ',Total balance,,,EUR,60,-60,0')
  const [debt] = parsed.entries

  it('is a bill with such a name, paid by one and owed whole by one other', () => {
    const to = (...rows) => read(...rows).entries.map(handedTo)
    expect(to('2026-03-05,Debt,General,30,EUR,30,-30,0', '2026-03-05,Prestito,General,30,EUR,0,30,-30')).toEqual(['Bob', 'Carol'])
    // Shared by the payer, or by two others; a payment already; nobody knows who paid.
    expect(
      to(
        '2026-03-05,Debt,General,30,EUR,15,-15,0',
        '2026-03-05,Debt,General,30,EUR,30,-15,-15',
        '2026-03-05,Debt,Payment,30,EUR,30,-30,0',
        '2026-03-05,Debt,General,30,EUR,0,0,0'
      )
    ).toEqual([null, null, null, null])
  })

  it('stays a bill unless somebody says so, and changes no balance either way', () => {
    const asBill = plan(parsed)
    expect(asBill.handed).toEqual([debt])
    expect([asBill.bills.length, asBill.payments.length, asBill.off]).toEqual([2, 0, false])

    const asPayment = plan(parsed, { asPayments: new Set([debt.key]) })
    expect([asPayment.bills.length, asPayment.off, asPayment.balances]).toEqual([1, false, asBill.balances])
    expect(toRequest('g', asPayment, IDS).new_payments).toEqual([
      { id: expect.any(String), key: debt.key, from_member: 'a', to_member: 'b', amount: 30, at: expect.any(String) },
    ])
  })

  it('is not asked about when it is here already', () => {
    expect(plan(parsed, { found: new Map([[debt.key, null]]) }).handed).toEqual([])
  })
})
