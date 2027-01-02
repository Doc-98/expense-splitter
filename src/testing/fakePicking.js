import { leftOf, withDone, withPick } from '../lib/picking'

// One bill's picking, in memory: what the database's functions answer in the
// tests of the pages. `fake.now` is the picking, and `fake.calls` what was asked.
export function createFakePicking({ me = 'm-alice', member = null } = {}) {
  const person = (id, name, more) => ({ id, name, avatar: null, account: true, active: true, status: 'none', unsigned: false, free: true, ...more })
  const item = (id, name, price, quantity = 1, state = 'open') => ({ id, name, price, quantity, state, picks: {}, shares: {} })
  const fake = {
    calls: [],
    fail: null, // the next call fails with this message
    key: null,
    now: {
      phase: 'picking',
      live: true,
      link: '00000000-0000-4000-8000-00000000000a',
      bill: { title: 'Market', currency: 'EUR', total: 24, payers: [{ id: 'm-alice', name: 'Alice' }] },
      people: [person('m-alice', 'Alice'), person('m-bob', 'Bob'), person('m-gina', 'Gina', { account: false })],
      items: [item('bread', 'Bread', 3), item('beer', 'Beer', 12, 6), item('cheese', 'Cheese', 6), item('milk', 'Milk', 3, 1, 'everyone')],
    },
  }
  const settle = (next) => {
    const waiting = next.live && next.people.some((p) => p.status !== 'done')
    const left = next.items.some((it) => leftOf(it) > 0)
    fake.now = { ...next, phase: waiting ? 'picking' : left ? 'checking' : 'settled' }
    return fake.now
  }
  fake.pickFor = (id, itemId, units = 1) => settle(withPick(fake.now, itemId, id, units))
  fake.finishFor = (...ids) => ids.forEach((id) => settle(withDone(fake.now, id, true)))
  const byLink = () => {
    const mine = fake.key && me
    if (fake.now.phase === 'settled') return { me: mine, member, settled: true, title: 'Market', currency: 'EUR', payers: fake.now.bill.payers, name: 'Gina', part: 4.5 }
    return { me: mine, member, picking: fake.now }
  }
  const answers = {
    get_picking: () => fake.now,
    get_usual_for_everyone: () => [{ name: 'Milk', printed_name: null, everyone: true }],
    start_picking: () => settle(fake.started ?? fake.now),
    add_to_picking: ({ person_id }) => settle({ ...fake.now, people: [...fake.now.people, person(person_id, 'Franco', { account: false })] }),
    stop_picking: () => settle({ ...fake.now, live: false, link: null }),
    set_pick: ({ target_item_id, person_id, units }) => settle(withPick(fake.now, target_item_id, person_id, units)),
    set_picking_done: ({ person_id, is_done }) => settle(withDone(fake.now, person_id, is_done)),
    settle_left: ({ item_ids, person_ids }) =>
      settle({
        ...fake.now,
        items: fake.now.items.map((it) => (item_ids.includes(it.id) ? { ...it, state: person_ids ? 'decided' : 'everyone' } : it)),
      }),
    open_pick_link: ({ picker_key }) => {
      if (fake.dead) return null
      fake.key = picker_key === 'key-1' ? picker_key : null
      return byLink()
    },
    claim_pick_link: ({ person_id }) => {
      if (fake.taken) return byLink()
      me = person_id
      fake.key = 'key-1'
      settle(withDone(fake.now, person_id, false))
      return { ...byLink(), key: 'key-1' }
    },
    pick_by_link: ({ target_item_id, units }) => (settle(withPick(fake.now, target_item_id, me, units)), byLink()),
    finish_by_link: ({ is_done }) => (settle(withDone(fake.now, me, is_done)), byLink()),
    leave_pick_link: () => {
      fake.key = null
      return byLink()
    },
  }
  fake.rpc = async (name, args) => {
    fake.calls.push([name, args])
    if (fake.fail) {
      const message = fake.fail
      fake.fail = null
      return { data: null, error: { message } }
    }
    return { data: structuredClone(answers[name](args)), error: null }
  }
  fake.asked = (name) => fake.calls.filter(([called]) => called === name).map(([, args]) => args)
  return fake
}
