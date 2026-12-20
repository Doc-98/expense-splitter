import { useEffect, useState } from 'react'
import { Outlet, useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { CurrencyOverride } from '../context/CurrencyProvider'
import { isNavigatorOnline } from '../lib/onlineStatus'
import {
  getCachedGroupCurrency,
  setCachedGroupCurrency,
  subscribeGroupCurrency,
} from '../lib/groupCurrencyCache'

// Layout route for every /groups/:groupId/** page. Overrides CurrencyContext
// with that group's stored currency_code so every component inside the group
// subtree formats money in the group's currency automatically.
export default function GroupCurrencyRoute() {
  const { groupId } = useParams()
  const [loaded, setLoaded] = useState(() => ({ groupId, code: getCachedGroupCurrency(groupId) }))
  const effectiveCurrency = loaded.groupId === groupId ? loaded.code : getCachedGroupCurrency(groupId)

  useEffect(() => {
    setLoaded({ groupId, code: getCachedGroupCurrency(groupId) })
    const unsubscribe = subscribeGroupCurrency(groupId, (code) => setLoaded({ groupId, code }))

    if (!isNavigatorOnline()) return unsubscribe

    let cancelled = false
    supabase
      .from('groups')
      .select('currency_code')
      .eq('id', groupId)
      .single()
      .then(({ data, error }) => {
        if (cancelled || error || !data?.currency_code) return
        setCachedGroupCurrency(groupId, data.currency_code)
      })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [groupId])

  return (
    <CurrencyOverride code={effectiveCurrency}>
      <Outlet />
    </CurrencyOverride>
  )
}
