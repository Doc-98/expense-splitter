import { useCallback, useEffect, useRef, useState } from 'react'
import { createLiveAnswer } from './liveAnswer'
import { loadErrorMessage } from './loadErrorMessage'
import { withDone, withPick } from './picking'
import { callPicking } from './usePicking'

// Nobody tells a phone without a login what changed, so it asks.
const ASK_MS = 4000
const ASK_DONE_MS = 10000
const IS_LINK = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

// This phone's key to the name it chose, by link. Only ever sent to the
// functions below.
const keyName = (link) => `spesa-pick-${link}`
function readKey(link) {
  try {
    return localStorage.getItem(keyName(link))
  } catch {
    return null
  }
}
function keepKey(link, key) {
  try {
    if (key) localStorage.setItem(keyName(link), key)
    else localStorage.removeItem(keyName(link))
  } catch {
    // Storage blocked: it lasts as long as the page.
  }
}

const inPicking = (change) => (answer) => (answer?.picking && answer.me ? { ...answer, picking: change(answer.picking, answer.me) } : answer)

// One bill's picking from a scanned code, with or without an account.
// `answer`: undefined until it's here, null when the link doesn't work, or
// { me, member, picking }, and { me, settled: true, ... } at the end.
// `lost`: this phone had chosen a name, and can't pick as that any more.
export function usePickLink(link, enabled) {
  const keyRef = useRef(null)
  const [{ answer, saving }, setShown] = useState({ answer: undefined, saving: false })
  const [failed, setFailed] = useState(null)
  const [problem, setProblem] = useState(null)
  const [lost, setLost] = useState(false)

  const [live] = useState(() => {
    keyRef.current = readKey(link)
    return createLiveAnswer({
      ask: () => (IS_LINK.test(link) ? callPicking('open_pick_link', { link_token: link, picker_key: keyRef.current }) : null),
      show: (next, waiting) => {
        if (next !== undefined && !next?.me && keyRef.current && !waiting) {
          keyRef.current = null
          keepKey(link, null)
          setLost(Boolean(next?.picking))
        }
        setShown({ answer: next, saving: waiting > 0 })
      },
    })
  })

  const load = useCallback(async () => {
    try {
      await live.load()
      setFailed(null)
    } catch (error) {
      setFailed(loadErrorMessage(error))
    }
  }, [live])

  const over = answer === null || Boolean(answer?.settled)
  const done = answer?.picking?.people.find((p) => p.id === answer.me)?.status === 'done'
  useEffect(() => {
    if (enabled) load()
  }, [enabled, load])
  useEffect(() => {
    if (!enabled || over) return undefined
    const ask = () => document.visibilityState === 'visible' && load()
    const timer = setInterval(ask, done ? ASK_DONE_MS : ASK_MS)
    document.addEventListener('visibilitychange', ask)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', ask)
    }
  }, [enabled, over, done, load])

  const change = useCallback(
    async (show, name, args) => {
      setProblem(null)
      const error = await live.save(inPicking(show), () => callPicking(name, { link_token: link, picker_key: keyRef.current, ...args }))
      if (error) setProblem(loadErrorMessage(error))
      return error
    },
    [live, link]
  )
  const asIs = (picking) => picking

  // Resolves to whether this phone is that person now. What's picked comes on
  // screen once `shown` resolves too.
  const claim = useCallback(
    async (personId, shown) => {
      setProblem(null)
      setLost(false)
      let mine = false
      const error = await live.save(
        (now) => now,
        async () => {
          const next = await callPicking('claim_pick_link', { link_token: link, person_id: personId })
          if (!next?.key) return next
          const { key, ...rest } = next
          await shown
          mine = true
          keyRef.current = key
          keepKey(link, key)
          return rest
        }
      )
      if (error) setProblem(loadErrorMessage(error))
      return mine
    },
    [live, link]
  )

  const leave = useCallback(
    () =>
      live
        .save(
          (now) => now,
          async () => {
            const next = await callPicking('leave_pick_link', { link_token: link, picker_key: keyRef.current })
            keyRef.current = null
            keepKey(link, null)
            return next
          }
        )
        .then((error) => {
          setProblem(error ? loadErrorMessage(error) : null)
          return error
        }),
    [live, link]
  )

  return {
    answer,
    saving,
    failed,
    problem,
    lost,
    reload: load,
    claim,
    leave,
    pick: (itemId, _personId, units) => change((p, me) => withPick(p, itemId, me, units), 'pick_by_link', { target_item_id: itemId, units }),
    finish: () => change(asIs, 'finish_by_link', { is_done: true }),
    reopen: () => change((p, me) => withDone(p, me, false), 'finish_by_link', { is_done: false }),
  }
}
