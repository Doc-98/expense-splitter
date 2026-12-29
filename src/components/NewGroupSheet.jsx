import { useState } from 'react'
import { useCurrency } from '../context/CurrencyContext'
import { setCachedGroupCurrency } from '../lib/groupCurrencyCache'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { supabase } from '../supabaseClient'
import Drawer from './Drawer'

// Names a new group and makes it. `onCreated` once it exists.
export default function NewGroupSheet({ onCreated, onClose }) {
  const { code: currency } = useCurrency()
  const { isOnline } = useOnlineStatus()
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(false)

  async function create(e) {
    e.preventDefault()
    if (!name.trim() || creating) return
    if (!isOnline) return setError(OFFLINE_READ_ONLY_MESSAGE)
    setCreating(true)
    setError(null)
    const { data, error: rpcError } = await supabase.rpc('create_group', { name: name.trim(), currency_code: currency })
    if (rpcError) {
      setError(rpcError.message)
      setCreating(false)
      return
    }
    if (data?.id && data?.currency_code) setCachedGroupCurrency(data.id, data.currency_code)
    onCreated()
    setDone(true)
  }

  return (
    <Drawer title="New group" done={done} onClose={onClose}>
      {() => (
        <form onSubmit={create}>
          <input
            type="text"
            className="drawer-field"
            aria-label="Group name"
            placeholder="Flat 3B, Lisbon trip…"
            value={name}
            data-autofocus
            onChange={(e) => setName(e.target.value)}
          />
          {error && (
            <p className="status-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="btn-primary drawer-done" disabled={!name.trim() || creating}>
            {creating ? 'Creating…' : 'Create group'}
          </button>
        </form>
      )}
    </Drawer>
  )
}
