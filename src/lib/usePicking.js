import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useCoalescedRunner } from './coalescedRunner'
import { createLiveAnswer } from './liveAnswer'
import { loadErrorMessage } from './loadErrorMessage'
import { withDone, withPick } from './picking'
import { resyncOnRejoin, useResync } from './realtimeResync'

const asIs = (answer) => answer

export async function callPicking(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data
}

// The picking on one of the group's bills (picking.js), kept current while
// others pick. `picking` is undefined until it's here, and null without one.
// `failed`: it couldn't be loaded. `problem` is about the last change, and
// `saving` says there are some on their way. Each change resolves to what went
// wrong, or null.
//
// A page with another bill needs a `key`: this stays with the one it began with.
export function usePicking(billId, isOnline, { intervalMs } = {}) {
  const [{ picking, saving }, setShown] = useState({ picking: undefined, saving: false })
  const [failed, setFailed] = useState(null)
  const [problem, setProblem] = useState(null)
  const [live] = useState(() =>
    createLiveAnswer({
      ask: () => callPicking('get_picking', { target_bill_id: billId }),
      show: (answer, waiting) => setShown({ picking: answer, saving: waiting > 0 }),
    })
  )

  const load = useCallback(async () => {
    try {
      await live.load()
      setFailed(null)
    } catch (error) {
      setFailed(loadErrorMessage(error))
    }
  }, [live])
  const loads = useCoalescedRunner(load, undefined, billId)
  const resync = useCallback(() => {
    if (isOnline) loads.schedule()
  }, [isOnline, loads])
  useResync(resync, { intervalMs })

  useEffect(() => {
    if (!isOnline) return undefined
    loads.now()
    const channel = supabase
      .channel(`picking-${billId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bill_pickings', filter: `bill_id=eq.${billId}` }, () => loads.schedule())
      .subscribe(resyncOnRejoin(resync))
    return () => {
      supabase.removeChannel(channel)
    }
  }, [billId, isOnline, loads, resync])

  const change = useCallback(
    async (show, name, args) => {
      setProblem(null)
      const error = await live.save(show, () => callPicking(name, { target_bill_id: billId, ...args }))
      if (error) {
        setProblem(loadErrorMessage(error))
        loads.schedule()
      }
      return error
    },
    [live, loads, billId]
  )

  return {
    picking,
    saving,
    failed,
    problem,
    reload: loads.now,
    pick: (itemId, personId, units) =>
      change((p) => withPick(p, itemId, personId, units), 'set_pick', { target_item_id: itemId, person_id: personId, units }),
    setDone: (personId, done) => change(asIs, 'set_picking_done', { person_id: personId, is_done: done }),
    start: (personIds, everyoneIds) => change(asIs, 'start_picking', { person_ids: personIds, everyone_item_ids: everyoneIds }),
    add: (personId) => change(asIs, 'add_to_picking', { person_id: personId }),
    stop: () => change(asIs, 'stop_picking', {}),
    settle: (itemIds, personIds = null) => change(asIs, 'settle_left', { item_ids: itemIds, person_ids: personIds }),
    reopen: (personId) => change((p) => withDone(p, personId, false), 'set_picking_done', { person_id: personId, is_done: false }),
  }
}
