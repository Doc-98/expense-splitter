import { useCallback, useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import GroupNotificationToggle from './GroupNotificationToggle'
import { Card, Failed, NameField, Note, Pick, Words } from './SettingsParts'
import { isNotFoundError } from '../lib/notFound'
import { groupViewCache } from '../lib/groupViewCache'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { CURRENCIES, DEFAULT_CURRENCY, currencyLabel, currencySymbol, normalizeCurrencyCode } from '../lib/currency'
import { getCachedGroupCurrency, setCachedGroupCurrency } from '../lib/groupCurrencyCache'

// Group settings > Name and currency.
export default function GroupGeneralSection({ isPersonal = false, onRenamed } = {}) {
  const { groupId } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const cachedName = groupViewCache.get(groupId)?.group?.name || ''
  const [name, setName] = useState(cachedName)
  const [currencyCode, setCurrencyCode] = useState(() => getCachedGroupCurrency(groupId) || DEFAULT_CURRENCY)
  const [isAdmin, setIsAdmin] = useState(false)
  const [savingCurrency, setSavingCurrency] = useState(false)
  const [error, setError] = useState(null)
  const [currencyError, setCurrencyError] = useState(null)

  const loadGroup = useCallback(async () => {
    const [{ data, error: loadError }, memberResult] = await Promise.all([
      supabase.from('groups').select('name, admin_id, currency_code').eq('id', groupId).single(),
      user?.id
        ? supabase
            .from('group_members')
            .select('id')
            .eq('group_id', groupId)
            .eq('user_id', user.id)
            .eq('active', true)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ])
    if (loadError) {
      // Already gone — bounce back to the groups list rather than sit here
      // showing a name field for a group that no longer exists.
      if (isNotFoundError(loadError)) {
        navigate('/', { state: { notice: 'This group is no longer available.' } })
        return
      }
      // The cached name stays: a passing network failure isn't "no name".
      setError(loadError.message)
      return
    }
    const nextCurrency = normalizeCurrencyCode(data?.currency_code)
    setName(data?.name || '')
    setCurrencyCode(nextCurrency)
    setCachedGroupCurrency(groupId, nextCurrency)
    setIsAdmin(Boolean(memberResult?.data?.id && memberResult.data.id === data?.admin_id))
  }, [groupId, navigate, user?.id])

  useEffect(() => {
    if (!isOnline) return
    loadGroup()
  }, [isOnline, loadGroup])

  async function saveName(next) {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    setError(null)
    const { error: renameError } = await supabase.from('groups').update({ name: next }).eq('id', groupId)
    if (renameError) {
      setError(renameError.message)
      return
    }
    setName(next)
    onRenamed?.(next)
  }

  async function saveCurrency(nextCode) {
    if (!isOnline) {
      setCurrencyError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    const normalized = normalizeCurrencyCode(nextCode)
    if (normalized === currencyCode) return
    const previous = currencyCode
    setCurrencyCode(normalized)
    setSavingCurrency(true)
    setCurrencyError(null)
    const { data, error: rpcError } = await supabase.rpc('set_group_currency', {
      target_group_id: groupId,
      new_currency_code: normalized,
    })
    setSavingCurrency(false)
    if (rpcError) {
      setCurrencyCode(previous)
      setCurrencyError(rpcError.message)
      return
    }
    const confirmed = normalizeCurrencyCode(data || normalized)
    setCurrencyCode(confirmed)
    setCachedGroupCurrency(groupId, confirmed)
  }

  const currencyOptions = CURRENCIES.some((c) => c.code === currencyCode)
    ? CURRENCIES
    : [{ code: currencyCode, symbol: currencySymbol(currencyCode).trim(), label: currencyLabel(currencyCode) }, ...CURRENCIES]

  return (
    <>
      <Card>
        <NameField label="Group name" saveLabel="Save group name" saved={name} disabled={!isOnline} onSave={saveName} />
        {isAdmin ? (
          <Pick
            label="Currency"
            name="Group currency"
            options={currencyOptions.map((c) => [c.code, `${c.symbol} ${c.code}`])}
            value={currencyCode}
            disabled={!isOnline || savingCurrency}
            onChange={saveCurrency}
          />
        ) : (
          <div className="set-line">
            <Words label="Currency" />
            <span className="set-now">
              {currencySymbol(currencyCode)} {currencyCode}
            </span>
          </div>
        )}
      </Card>
      <Failed>{error || currencyError}</Failed>
      <Note>
        {isAdmin
          ? 'Changing the currency changes the symbol only: amounts aren’t converted.'
          : 'Only the group admin can change the group currency.'}
      </Note>

      {!isPersonal && <GroupNotificationToggle groupId={groupId} />}
    </>
  )
}
