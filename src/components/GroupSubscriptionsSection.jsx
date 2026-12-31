import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useEscapeKey } from '../lib/useEscapeKey'
import { toDateInputValue, formatShortDate } from '../lib/billDate'
import {
  addRecurringBill,
  updateRecurringBill,
  setRecurringBillActive,
  deleteRecurringBill,
  countRecurringBillOccurrences,
} from '../lib/recurringBills'
import { fetchGroupSubscriptionsData } from '../lib/prefetchGroupSettings'
import { groupSubscriptionsCache } from '../lib/groupSubscriptionsCache'
import { useOnlineStatus } from '../lib/onlineStatus'
import { useCurrency } from '../context/CurrencyContext'
import { parseNumber } from '../lib/parseNumber'
import { categoryColor } from '../lib/categoryPalette'
import { slideAway } from '../lib/slideAway'
import Drawer from './Drawer'
import { DayLeaf } from './SettingsPictures'
import { Card, Failed, Note, Unfolds, Words } from './SettingsParts'
import { PlusIcon } from './icons'

const FREQUENCY_LABELS = { weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' }

// Group settings > Subscriptions. That's the name people see: the database
// table (recurring_bills) and lib/recurringBills.js keep theirs.
export default function GroupSubscriptionsSection() {
  const { groupId } = useParams()
  const { isOnline } = useOnlineStatus()
  const { user } = useAuth()
  const { format } = useCurrency()

  // Seeded straight from groupSubscriptionsCache when there's anything
  // there — either a prefetch fired the instant the group page's own
  // Settings (gear) icon was clicked (see prefetchGroupSettings.js/
  // GroupView.jsx) or a previous visit this session. Deliberately its own
  // cache, not shared with groupRosterCache — see groupSubscriptionsCache.js
  // for why.
  const cached = groupSubscriptionsCache.get(groupId)
  const [members, setMembers] = useState(cached?.members ?? [])
  const [categories, setCategories] = useState(cached?.categories ?? [])
  const [templates, setTemplates] = useState(cached?.templates ?? [])
  const [isPersonal, setIsPersonal] = useState(cached?.isPersonal ?? false)
  const [error, setError] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null) // { template, count, total } | null
  const [deleting, setDeleting] = useState(false)

  const [title, setTitle] = useState('')
  const [amount, setAmount] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [paidBy, setPaidBy] = useState('')
  const [splitMemberIds, setSplitMemberIds] = useState([])
  const [frequency, setFrequency] = useState('monthly')
  const [startDate, setStartDate] = useState(() => toDateInputValue(new Date()))
  const deleteSheetRef = useRef(null)
  useEscapeKey(() => !deleting && setDeleteTarget(null), Boolean(deleteTarget))
  useEffect(() => {
    if (deleteTarget) deleteSheetRef.current?.focus()
  }, [deleteTarget])
  // The template currently being edited (its id), or null while the form
  // below is in its normal "add a new one" mode — the exact same fields
  // double as the edit form, just pre-filled and branching to
  // updateRecurringBill instead of addRecurringBill on submit (see
  // submitForm). Frequency/startDate aren't part of either state above
  // that edit mode touches — see updateRecurringBill's own comment for why.
  const [editingId, setEditingId] = useState(null)
  // 'open', 'leaving' once it's saved, or null.
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  // Counts every time the drawer opens or closes: what was being saved in one
  // must not touch the next.
  const visit = useRef(0)
  // The one a save was started in.
  const savedIn = useRef(null)
  const [openId, setOpenId] = useState(null)

  const load = useCallback(async () => {
    try {
      const data = await fetchGroupSubscriptionsData(groupId)
      setMembers(data.members)
      setCategories(data.categories)
      setTemplates(data.templates)
      setIsPersonal(data.isPersonal)
      groupSubscriptionsCache.set(groupId, data)
    } catch (err) {
      setError(err.message)
    }
  }, [groupId])

  useEffect(() => {
    if (!isOnline) return
    load()
  }, [isOnline, load])

  useEffect(() => {
    // Default a brand new subscription to splitting with everyone
    // currently active, same default every other "who splits this"
    // control in the app uses — adjustable per-subscription afterward.
    if (members.length > 0 && splitMemberIds.length === 0) {
      setSplitMemberIds(members.map((m) => m.id))
      setPaidBy((p) => p || members[0].id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members])

  function toggleSplitMember(memberId) {
    setSplitMemberIds((ids) => (ids.includes(memberId) ? ids.filter((id) => id !== memberId) : [...ids, memberId]))
  }

  // Real gate on whether submitting would actually do anything — title and
  // a genuinely positive amount always matter; the split-members check only
  // applies to a real group (a personal space has nobody to split with, and
  // hides that whole section). Category isn't checked separately: its
  // select always holds a value (blank = "Uncategorized", a deliberate
  // choice, not a placeholder), so it's already satisfied no matter what.
  const hasBasics = Boolean(title.trim()) && parseNumber(amount) > 0
  const canSubmit = hasBasics && (isPersonal || (splitMemberIds.length > 0 && Boolean(paidBy)))

  // `members` only holds people still in the group, so a payer missing from
  // it has left. The database pauses such a subscription the next time it
  // comes due (see generate_due_recurring_bills in supabase/schema.sql), so
  // the list says why, and resuming asks for a new payer first. Not judged
  // until the roster has loaded.
  const payerLeft = (t) => !isPersonal && members.length > 0 && Boolean(t.paid_by) && !members.some((m) => m.id === t.paid_by)

  function resetToBlank() {
    setTitle('')
    setAmount('')
    setCategoryId('')
    setPaidBy(members[0]?.id || '')
    setSplitMemberIds(members.map((m) => m.id))
  }

  function startEdit(template) {
    setEditingId(template.id)
    setTitle(template.title)
    setAmount(String(template.amount))
    setCategoryId(template.category_id || '')
    // A payer who has left isn't in the dropdown; leave it empty so a new
    // one has to be picked, rather than silently saving the old one again.
    setPaidBy(members.some((m) => m.id === template.paid_by) ? template.paid_by : '')
    setSplitMemberIds(template.split_member_ids || [])
    setError(null)
    visit.current += 1
    setForm('open')
  }

  function startNew() {
    if (form === 'leaving') clearForNext()
    visit.current += 1
    setForm('open')
  }

  // Who pays, who splits it and the category stay, for adding several alike in
  // a row.
  function clearForNext() {
    setTitle('')
    setAmount('')
  }

  function closeForm() {
    const isSaving = saving && savedIn.current === visit.current
    visit.current += 1
    setForm(null)
    setError(null)
    if (editingId) {
      setEditingId(null)
      resetToBlank()
    } else if (form === 'leaving' || isSaving) clearForNext()
  }

  async function submitForm(e) {
    e.preventDefault()
    if (!canSubmit || saving || !isOnline || form === 'leaving') return
    setError(null)
    setSaving(true)
    const during = visit.current
    savedIn.current = during
    try {
      if (editingId) {
        await updateRecurringBill(supabase, editingId, {
          title: title.trim(),
          amount: parseNumber(amount) || 0,
          categoryId: categoryId || null,
          paidBy: paidBy || null,
          splitMemberIds,
        })
      } else {
        await addRecurringBill(supabase, groupId, user.id, {
          title: title.trim(),
          amount: parseNumber(amount) || 0,
          categoryId: categoryId || null,
          paidBy: paidBy || null,
          splitMemberIds,
          frequency,
          startDate: new Date(`${startDate}T00:00:00`),
        })
      }
      if (visit.current === during) setForm('leaving')
      load()
    } catch (err) {
      // Closed meanwhile, so it may show in another one's form: say which.
      setError(visit.current === during ? err.message : `${title.trim()} wasn’t saved: ${err.message}`)
      // Nothing else begun: it's there to try again.
      if (!editingId && visit.current === during + 1) {
        setTitle(title)
        setAmount(amount)
      }
    } finally {
      setSaving(false)
    }
  }

  async function togglePause(template) {
    if (!template.active && payerLeft(template)) {
      // It would only pause again: whoever pays has to change first.
      startEdit(template)
      setError(`${template.title} was paused because the person paying for it left the group. Choose who pays now, save, then resume it.`)
      return
    }
    setError(null)
    try {
      await setRecurringBillActive(supabase, template.id, !template.active)
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  async function openDeleteConfirm(template) {
    setError(null)
    try {
      const { count, total } = await countRecurringBillOccurrences(supabase, template.id)
      setDeleteTarget({ template, count, total })
    } catch (err) {
      setError(err.message)
    }
  }

  async function confirmDelete(deleteOccurrences) {
    if (!deleteTarget) return
    setDeleting(true)
    setError(null)
    try {
      await deleteRecurringBill(supabase, deleteTarget.template.id, deleteOccurrences)
      setDeleteTarget(null)
      load()
    } catch (err) {
      setError(err.message)
    } finally {
      setDeleting(false)
    }
  }

  const nameOf = (id) => members.find((m) => m.id === id)?.name || 'Someone'
  const categoryNameOf = (id) => categories.find((c) => c.id === id)?.name

  return (
    <>
      {templates.length > 0 && (
        <Card as="ul">
          {templates.map((t) => (
            <li key={t.id} className={t.active ? undefined : 'is-paused'}>
              <Unfolds
                open={openId === t.id}
                onToggle={() => setOpenId(openId === t.id ? null : t.id)}
                line={
                  <>
                    <DayLeaf date={t.next_due_date} />
                    <Words
                      label={t.title}
                      hint={[
                        t.active ? FREQUENCY_LABELS[t.frequency] : 'Paused',
                        !isPersonal && `paid by ${payerLeft(t) ? 'someone who has left' : nameOf(t.paid_by)}`,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    />
                    <b className="mono">{format(t.amount)}</b>
                  </>
                }
              >
                <span className="set-sub">
                  {t.active ? 'Next on' : 'It was next due on'} {formatShortDate(t.next_due_date)}
                </span>
                {categoryNameOf(t.category_id) && (
                  <span className="item-row-category">
                    <span
                      className="category-dot"
                      style={{ background: categoryColor(categories.find((c) => c.id === t.category_id)?.color) }}
                    />
                    {categoryNameOf(t.category_id)}
                  </span>
                )}
                {payerLeft(t) && (
                  <p>
                    {t.active
                      ? 'Its payer has left the group, so it will pause when it’s next due. Choose a new payer to keep it going.'
                      : 'Paused because its payer left the group. Choose a new payer, then resume.'}
                  </p>
                )}
                <div className="set-buttons">
                  <button type="button" className="set-small" disabled={!isOnline} onClick={() => startEdit(t)}>
                    Edit
                  </button>
                  <button type="button" className="set-small" disabled={!isOnline} onClick={() => togglePause(t)}>
                    {t.active ? 'Pause' : 'Resume'}
                  </button>
                  <button type="button" className="set-small is-warn" disabled={!isOnline} onClick={() => openDeleteConfirm(t)}>
                    Delete
                  </button>
                </div>
              </Unfolds>
            </li>
          ))}
        </Card>
      )}
      {!form && !deleteTarget && <Failed>{error}</Failed>}

      <button type="button" className="set-main" disabled={!isOnline} onClick={startNew}>
        <PlusIcon size={18} />
        New subscription
      </button>
      {form && (
        <Drawer title={editingId ? 'Edit subscription' : 'New subscription'} done={form === 'leaving'} onClose={closeForm}>
          {() => (
            <>
              <Failed>{error}</Failed>
              <form onSubmit={submitForm} className="stacked-form">
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title (e.g. Rent)" />
                <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount" inputMode="decimal" />

                <div className="stacked-form-row">
                  <label className="muted">
                    Category
                    <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                      <option value="">Uncategorized</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!isPersonal && (
                    <label className="muted">
                      Paid by
                      <select value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
                        {!paidBy && (
                          <option value="" disabled>
                            Choose who pays
                          </option>
                        )}
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                {editingId ? (
                  <p className="muted">
                    How often it repeats, and from when, can't be changed: delete it and set up a new one for that.
                  </p>
                ) : (
                  <div className="stacked-form-row">
                    <label className="muted">
                      Repeats
                      <select value={frequency} onChange={(e) => setFrequency(e.target.value)}>
                        <option value="weekly">Weekly</option>
                        <option value="monthly">Monthly</option>
                        <option value="yearly">Yearly</option>
                      </select>
                    </label>
                    <label className="muted">
                      Starting
                      <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                    </label>
                  </div>
                )}

                {!isPersonal && (
                  <>
                    <span className="muted">Split with:</span>
                    <div className="chip-row">
                      {members.map((m) => (
                        <label key={m.id} className={splitMemberIds.includes(m.id) ? 'buyer-chip active' : 'buyer-chip'}>
                          <input type="checkbox" checked={splitMemberIds.includes(m.id)} onChange={() => toggleSplitMember(m.id)} />
                          {m.name}
                        </label>
                      ))}
                    </div>
                  </>
                )}

                <button type="submit" className="set-main" disabled={!canSubmit || saving || !isOnline}>
                  {editingId ? 'Save changes' : 'Add subscription'}
                </button>
                {!canSubmit && (
                  <Note className="is-centred">
                    {hasBasics ? 'Choose who pays and who splits it to continue' : 'Fill in a title and an amount to continue'}
                  </Note>
                )}
              </form>
            </>
          )}
        </Drawer>
      )}
      <Note>
        Each one turns into a bill by itself on its day, or the next time someone opens this group after it.
      </Note>

      {deleteTarget && (
        <div className="sheet-backdrop" ref={slideAway} onClick={() => !deleting && setDeleteTarget(null)}>
          <div
            ref={deleteSheetRef}
            className="sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sub-delete-title"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-grabber" />
            <h2 id="sub-delete-title">Delete "{deleteTarget.template.title}"?</h2>
            {deleteTarget.count > 0 ? (
              <p>
                This subscription has already created {deleteTarget.count}{' '}
                {deleteTarget.count === 1 ? 'bill' : 'bills'} (totaling {format(deleteTarget.total)}). Deleting just
                the subscription leaves those bills exactly as they are — pick "Delete the bills too" only if this
                subscription was a mistake you want undone entirely, not kept.
              </p>
            ) : (
              <p>This subscription hasn't created any bills yet.</p>
            )}
            <Failed>{error}</Failed>
            <div className="sheet-actions sheet-actions-wrap">
              <button type="button" className="btn-secondary" onClick={() => setDeleteTarget(null)} disabled={deleting}>
                Cancel
              </button>
              <button type="button" className="btn-secondary" onClick={() => confirmDelete(false)} disabled={deleting || !isOnline}>
                {deleting ? 'Deleting…' : 'Keep the bills'}
              </button>
              {deleteTarget.count > 0 && (
                <button type="button" className="btn-danger" onClick={() => confirmDelete(true)} disabled={deleting || !isOnline}>
                  {deleting ? 'Deleting…' : 'Delete the bills too'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
