import { useCallback, useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { ArrowRightIcon } from './icons'
import GroupNotificationToggle from './GroupNotificationToggle'
import { isNotFoundError } from '../lib/notFound'
import { groupViewCache } from '../lib/groupViewCache'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { CURRENCIES, DEFAULT_CURRENCY, currencyLabel, currencySymbol, normalizeCurrencyCode } from '../lib/currency'
import { getCachedGroupCurrency, setCachedGroupCurrency } from '../lib/groupCurrencyCache'

// Lifted as-is from what used to be GroupSettings.jsx's own top section —
// self-contained (own fetch, own save) same as every other Group Settings
// section now, rather than reading group data a parent shell already
// loaded. `name` (what's actually saved) and `nameDraft` (the input) stay
// separate so an unsaved in-progress edit here can't leak into anything
// elsewhere that trusts the group's *real* current name (Members' invite
// text, Danger Zone's typed-name confirmations) — those each read the
// group's name fresh themselves rather than through this component, so
// there's nothing to keep in sync here beyond this one field.
export default function GroupGeneralSection({ isPersonal = false } = {}) {
  const { groupId } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const cachedName = groupViewCache.get(groupId)?.group?.name || ''
  const [name, setName] = useState(cachedName)
  const [nameDraft, setNameDraft] = useState(cachedName)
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
      // Leaves name/nameDraft alone rather than blanking a real group name
      // to empty string on a transient network failure — that would read
      // as "this group got renamed to nothing" rather than "the fetch
      // failed."
      setError(loadError.message)
      return
    }
    const nextCurrency = normalizeCurrencyCode(data?.currency_code)
    setName(data?.name || '')
    setNameDraft(data?.name || '')
    setCurrencyCode(nextCurrency)
    setCachedGroupCurrency(groupId, nextCurrency)
    setIsAdmin(Boolean(memberResult?.data?.id && memberResult.data.id === data?.admin_id))
  }, [groupId, navigate, user?.id])

  useEffect(() => {
    if (!isOnline) return
    loadGroup()
  }, [isOnline, loadGroup])

  async function saveName(e) {
    e.preventDefault()
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    const trimmed = nameDraft.trim()
    if (!trimmed || trimmed === name) return
    setError(null)
    const { error: renameError } = await supabase.from('groups').update({ name: trimmed }).eq('id', groupId)
    if (renameError) {
      setError(renameError.message)
    } else {
      setName(trimmed)
    }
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
      <h2 className="settings-section-title">Group name</h2>
      <form onSubmit={saveName} className="inline-form">
        <div className="input-with-submit">
          <input
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            placeholder="Group name"
            disabled={!isOnline}
          />
          <button
            type="submit"
            className="input-submit-btn"
            disabled={!isOnline || !nameDraft.trim() || nameDraft.trim() === name}
            aria-label="Save group name"
          >
            <ArrowRightIcon size={16} />
          </button>
        </div>
      </form>
      {error && <p className="status-error">{error}</p>}

      <h2 className="settings-section-title">Group currency</h2>
      <div className="settings-row">
        <span>Currency</span>
        {isAdmin ? (
          <select
            aria-label="Group currency"
            value={currencyCode}
            disabled={!isOnline || savingCurrency}
            onChange={(e) => saveCurrency(e.target.value)}
          >
            {currencyOptions.map((c) => (
              <option key={c.code} value={c.code}>
                {c.symbol} {c.code} — {c.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="mono">
            {currencySymbol(currencyCode)} {currencyCode}
          </span>
        )}
      </div>
      <p className="muted">
        {isAdmin
          ? 'Shown on all bills, balances, and stats in this group. Changing currency updates the symbol only — amounts are not converted.'
          : 'Only the group admin can change the group currency.'}
      </p>
      {currencyError && <p className="status-error">{currencyError}</p>}

      {!isPersonal && <GroupNotificationToggle groupId={groupId} />}
    </>
  )
}
