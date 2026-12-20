import { useEffect, useState } from 'react'
import { Outlet, useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { CurrencyOverride } from '../context/CurrencyProvider'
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
  const [groupCurrency, setGroupCurrency] = useState(() => getCachedGroupCurrency(groupId))

  useEffect(() => {
    setGroupCurrency(getCachedGroupCurrency(groupId))
    const unsubscribe = subscribeGroupCurrency(groupId, setGroupCurrency)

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
    <CurrencyOverride code={groupCurrency}>
      <Outlet />
    </CurrencyOverride>
  )
}
