import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { snapshotAndRemoveMember } from '../lib/leaveGroup'
import { listNames } from '../lib/listNames'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { canGrow, closePage } from '../lib/pageGrowth'
import Drawer from './Drawer'
import { PlusIcon, PieChartIcon, SettleIcon } from './icons'

// After the page has come in.
const WAIT_MS = 850

const FACTS = [
  [PlusIcon, 'Add a bill with the + button, or photograph the receipt'],
  [PieChartIcon, 'Bills from before you came stay between the others'],
  [SettleIcon, 'You start all even: nobody owes anybody anything'],
]

// Comes up once in a group you've just joined from its link: who's in it, how
// it starts, and the way out if it's the wrong one. `back`: you had left it
// before, so none of that is news, and there may be money open. `member`: you,
// in this group.
export default function WelcomeDrawer({ group, member, categories, names, back, onClose }) {
  const navigate = useNavigate()
  const { isOnline } = useOnlineStatus()
  const [due, setDue] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState(null)
  useEffect(() => {
    const timer = setTimeout(() => setDue(true), WAIT_MS)
    return () => clearTimeout(timer)
  }, [])

  async function takeMeOut() {
    if (leaving) return
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    setLeaving(true)
    setError(null)
    try {
      await snapshotAndRemoveMember({ groupId: group.id, groupName: group.name, member, categories })
      const go = () => navigate('/', { replace: true, state: { notice: `You're out of ${group.name}.` } })
      if (canGrow()) closePage('group', go, group.id)
      else go()
    } catch (err) {
      setError(err.message)
      setLeaving(false)
    }
  }

  if (!due) return null
  return (
    <Drawer title={back ? `Welcome back to ${group.name}` : `Welcome to ${group.name}`} className="welcome-drawer" locked={leaving} onClose={onClose}>
      {(close) => (
        <>
          {names.length > 0 && <p>With {listNames(names)}.</p>}
          {!back && (
            <ul className="welcome-facts">
              {FACTS.map(([Icon, text]) => (
                <li key={text}>
                  <span className="set-icon">
                    <Icon size={22} />
                  </span>
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          )}
          {error && (
            <p className="status-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="btn-primary" disabled={leaving} onClick={close}>
            Look around
          </button>
          {!back && (
            <button type="button" className="btn-secondary" disabled={leaving} onClick={takeMeOut}>
              {leaving ? 'Taking you out…' : 'Not my group, take me out'}
            </button>
          )}
        </>
      )}
    </Drawer>
  )
}
