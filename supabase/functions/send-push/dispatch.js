// Pure outbox dispatch and delivery logic for the `send-push` Edge Function.
// Kept dependency-free ESM JavaScript so Vitest can test multi-recipient retry
// splitting, budget-alert persistence on transient errors, actor exclusion on
// group budget alerts, quiet-hours deferral, and push TTL directly.

import {
  buildNotificationPayload,
  filterRecipients,
  isInQuietHours,
  nextQuietHoursEnd,
} from './payload.js'

export const MAX_ATTEMPTS = 5
export const PUSH_TTL_SECONDS = 86400

export async function fetchUserContext(supabase, userIds, groupId) {
  if (userIds.length === 0) {
    return { prefsByUser: {}, mutedByUser: {}, tzByUser: {}, subsByUser: {} }
  }

  const [prefsRes, profilesRes, subsRes, mutedRes] = await Promise.all([
    supabase.from('notification_preferences').select('*').in('user_id', userIds),
    supabase.from('profiles').select('id, display_name, time_zone').in('id', userIds),
    supabase.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').in('user_id', userIds),
    groupId
      ? supabase
          .from('group_notification_settings')
          .select('user_id, muted')
          .eq('group_id', groupId)
          .in('user_id', userIds)
      : Promise.resolve({ data: [], error: null }),
  ])

  const prefsByUser = {}
  for (const row of prefsRes.data || []) prefsByUser[row.user_id] = row

  const tzByUser = {}
  for (const row of profilesRes.data || []) tzByUser[row.id] = row.time_zone

  const mutedByUser = {}
  for (const row of mutedRes.data || []) mutedByUser[row.user_id] = Boolean(row.muted)

  const subsByUser = {}
  for (const row of subsRes.data || []) {
    if (!subsByUser[row.user_id]) subsByUser[row.user_id] = []
    subsByUser[row.user_id].push(row)
  }

  return { prefsByUser, mutedByUser, tzByUser, subsByUser }
}

export async function deliverToUser({
  supabase,
  appServer,
  userId,
  subs,
  payload,
  retrySubscriptionIds = null,
}) {
  const activeSubs =
    Array.isArray(retrySubscriptionIds) && retrySubscriptionIds.length > 0
      ? (subs || []).filter((s) => retrySubscriptionIds.includes(s.id))
      : subs || []

  if (activeSubs.length === 0) {
    return { sent: 0, transientError: null, failedSubIds: [], userId }
  }

  let sent = 0
  let transientError = null
  const failedSubIds = []
  const encoded = JSON.stringify(payload)

  for (const sub of activeSubs) {
    try {
      const subscriber = appServer.subscribe({
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      })
      await subscriber.pushTextMessage(encoded, { ttl: PUSH_TTL_SECONDS })
      sent += 1
      await supabase
        .from('push_subscriptions')
        .update({ last_used_at: new Date().toISOString(), last_error_at: null })
        .eq('id', sub.id)
    } catch (err) {
      const status = err?.response?.status ?? err?.statusCode ?? 0
      if (status === 404 || status === 410) {
        // Subscription expired or revoked at the browser push service -> auto-clean.
        await supabase.from('push_subscriptions').delete().eq('id', sub.id)
      } else {
        transientError = `Push HTTP ${status || 'error'}`
        failedSubIds.push(sub.id)
        await supabase
          .from('push_subscriptions')
          .update({ last_error_at: new Date().toISOString() })
          .eq('id', sub.id)
      }
    }
  }

  return { sent, transientError, failedSubIds, userId }
}

async function resolveBillEvent(supabase, row) {
  const { data: bill } = await supabase
    .from('bills')
    .select('id, group_id, title, paid_by, created_by, recurring_bill_id')
    .eq('id', row.entity_id)
    .maybeSingle()

  if (!bill) return { skip: true }

  const [{ data: group }, { data: items }, { data: payers }, { data: members }] = await Promise.all([
    supabase.from('groups').select('id, name, currency_code, is_personal').eq('id', bill.group_id).maybeSingle(),
    supabase.from('items').select('id, total_price').eq('bill_id', bill.id),
    supabase.from('bill_payers').select('member_id, amount').eq('bill_id', bill.id),
    supabase.from('group_members').select('id, user_id, display_name, active').eq('group_id', bill.group_id),
  ])

  if (!group) return { skip: true }
  const totalAmount = (items || []).reduce((sum, item) => sum + Number(item.total_price || 0), 0)
  const isPicking = row.event_type === 'everybody_picked' || row.event_type === 'picked_as_you'
  if (totalAmount <= 0 && !isPicking) return { skip: true }

  const itemIds = (items || []).map((i) => i.id)
  const { data: shares } =
    itemIds.length > 0
      ? await supabase.from('item_shares').select('item_id, member_id, shares').in('item_id', itemIds)
      : { data: [] }

  // Compute each member's consumed share for detailed notifications.
  const sharesByItem = new Map()
  for (const s of shares || []) {
    if (!sharesByItem.has(s.item_id)) sharesByItem.set(s.item_id, [])
    sharesByItem.get(s.item_id).push(s)
  }
  const memberShareAmount = new Map()
  const involvedMemberIds = new Set()
  if (bill.paid_by) involvedMemberIds.add(bill.paid_by)
  for (const p of payers || []) {
    if (p.member_id) involvedMemberIds.add(p.member_id)
  }
  for (const item of items || []) {
    const itemShares = sharesByItem.get(item.id) || []
    const weightSum = itemShares.reduce((acc, s) => acc + Number(s.shares || 0), 0)
    if (weightSum <= 0) continue
    for (const s of itemShares) {
      involvedMemberIds.add(s.member_id)
      const portion = (Number(item.total_price || 0) * Number(s.shares || 0)) / weightSum
      memberShareAmount.set(s.member_id, (memberShareAmount.get(s.member_id) || 0) + portion)
    }
  }

  // Once everybody has picked their own items, all of them hear about it, also
  // who had nothing. Either may not be true any more by the time it goes out.
  if (isPicking) {
    const { data: pickers } = await supabase.from('bill_pickers').select('member_id, done_at, unsigned').eq('bill_id', bill.id)
    if (!pickers?.length) return { skip: true }
    const memberById = new Map((members || []).map((m) => [m.id, m]))
    const noLongerTrue =
      row.event_type === 'everybody_picked'
        ? pickers.some((p) => !p.done_at && memberById.get(p.member_id)?.active)
        : !pickers.some((p) => p.unsigned && memberById.get(p.member_id)?.user_id === row.target_user_id)
    if (noLongerTrue) return { skip: true }
    involvedMemberIds.clear()
    for (const p of pickers) involvedMemberIds.add(p.member_id)
  }

  const activeRealMembers = (members || []).filter((m) => m.active && m.user_id)
  const memberByUserId = new Map(activeRealMembers.map((m) => [m.user_id, m]))
  const candidateUserIds = activeRealMembers
    .filter((m) => involvedMemberIds.has(m.id))
    .map((m) => m.user_id)

  // Resolve actor display name from profiles.
  let actorName = 'Someone'
  if (row.actor_user_id) {
    const { data: actorProfile } = await supabase
      .from('profiles')
      .select('display_name')
      .eq('id', row.actor_user_id)
      .maybeSingle()
    if (actorProfile?.display_name) actorName = actorProfile.display_name
  }

  return {
    skip: false,
    groupId: group.id,
    isPersonalScope: Boolean(group.is_personal),
    candidateUserIds,
    buildEventForUser: (userId) => {
      const m = memberByUserId.get(userId)
      return {
        eventType: row.event_type,
        groupId: group.id,
        groupName: group.name,
        currencyCode: group.currency_code || 'EUR',
        billId: bill.id,
        billTitle: bill.title,
        totalAmount,
        actorName,
        recipientShare: m ? memberShareAmount.get(m.id) || 0 : 0,
      }
    },
  }
}

async function resolvePaymentEvent(supabase, row) {
  const { data: payment } = await supabase
    .from('payments')
    .select('id, group_id, from_member, to_member, amount, created_by')
    .eq('id', row.entity_id)
    .maybeSingle()

  if (!payment) return { skip: true }

  const [{ data: group }, { data: members }] = await Promise.all([
    supabase.from('groups').select('id, name, currency_code, is_personal').eq('id', payment.group_id).maybeSingle(),
    supabase
      .from('group_members')
      .select('id, user_id, display_name, active')
      .in('id', [payment.from_member, payment.to_member]),
  ])

  if (!group || group.is_personal) return { skip: true }

  const memberMap = new Map((members || []).map((m) => [m.id, m]))
  const fromMember = memberMap.get(payment.from_member)
  const toMember = memberMap.get(payment.to_member)

  const profileIds = [fromMember?.user_id, toMember?.user_id].filter(Boolean)
  const { data: profiles } =
    profileIds.length > 0
      ? await supabase.from('profiles').select('id, display_name').in('id', profileIds)
      : { data: [] }
  const profileMap = new Map((profiles || []).map((p) => [p.id, p.display_name]))

  const fromName = (fromMember?.user_id && profileMap.get(fromMember.user_id)) || fromMember?.display_name || 'Someone'
  const toName = (toMember?.user_id && profileMap.get(toMember.user_id)) || toMember?.display_name || 'someone'

  const candidateUserIds = [fromMember, toMember]
    .filter((m) => m && m.active && m.user_id)
    .map((m) => m.user_id)

  return {
    skip: false,
    groupId: group.id,
    isPersonalScope: false,
    candidateUserIds,
    buildEventForUser: () => ({
      eventType: 'payment_recorded',
      groupId: group.id,
      groupName: group.name,
      currencyCode: group.currency_code || 'EUR',
      paymentId: payment.id,
      fromName,
      toName,
      amount: Number(payment.amount || 0),
    }),
  }
}

export async function processBudgetAlertsForGroup(supabase, appServer, row, { now = new Date() } = {}) {
  const { data: alerts, error } = await supabase.rpc('evaluate_group_budget_alerts', {
    p_group_id: row.group_id,
  })
  if (error) throw error
  if (!alerts || alerts.length === 0) return { sent: 0, deferred: false, transientError: null }

  let totalSent = 0
  let anyDeferred = false
  let enqueueError = null

  for (const alert of alerts) {
    const isPersonal = alert.scope === 'personal'
    const candidateUserIds = [alert.target_user_id].filter(Boolean)
    const { prefsByUser, mutedByUser, tzByUser, subsByUser } = await fetchUserContext(
      supabase,
      candidateUserIds,
      isPersonal ? null : alert.group_id
    )
    // Owner decision (#77): leave the actor out of shared group budget alerts;
    // personal budget alerts still notify the owner.
    const recipients = filterRecipients({
      eventType: 'budget_alert',
      actorUserId: isPersonal ? null : row.actor_user_id || null,
      candidateUserIds,
      preferencesByUser: prefsByUser,
      mutedByUser,
      isPersonalScope: isPersonal,
    })

    for (const userId of recipients) {
      const prefs = prefsByUser[userId]
      const tz = tzByUser[userId]
      if (prefs?.quiet_hours_enabled && isInQuietHours(now, tz, prefs.quiet_hours_start, prefs.quiet_hours_end)) {
        const deliverAt = nextQuietHoursEnd(now, tz, prefs.quiet_hours_start, prefs.quiet_hours_end)
        const { error: deferErr } = await supabase.from('push_outbox').insert({
          event_type: 'budget_alert',
          group_id: isPersonal ? null : alert.group_id,
          actor_user_id: isPersonal ? null : row.actor_user_id || null,
          target_user_id: userId,
          entity_id: crypto.randomUUID(),
          payload_meta: { precomputed_alert: alert },
          deliver_after: deliverAt.toISOString(),
        })
        if (deferErr && deferErr.code !== '23505') {
          enqueueError = deferErr.message || 'defer error'
        } else {
          anyDeferred = true
        }
        continue
      }

      const payload = buildNotificationPayload(
        {
          eventType: 'budget_alert',
          scope: alert.scope,
          groupId: alert.group_id,
          groupName: alert.group_name,
          currencyCode: alert.currency_code || 'EUR',
          categoryKey: alert.category_key,
          categoryName: alert.category_name,
          spentAmount: Number(alert.spent_amount),
          limitAmount: Number(alert.limit_amount),
          thresholdPct: Number(alert.threshold_pct),
          actualPct: Number(alert.actual_pct),
        },
        prefs?.content_privacy || 'private'
      )
      const res = await deliverToUser({
        supabase,
        appServer,
        userId,
        subs: subsByUser[userId] || [],
        payload,
      })
      totalSent += res.sent

      // evaluate_group_budget_alerts already recorded this crossing in
      // budget_alert_sent to deduplicate concurrent runs; if delivery hits a
      // transient push error, persist a per-recipient precomputed_alert outbox
      // row so retries resend this exact alert without losing it.
      if (res.transientError) {
        const { error: retryErr } = await supabase.from('push_outbox').insert({
          event_type: 'budget_alert',
          group_id: isPersonal ? null : alert.group_id,
          actor_user_id: isPersonal ? null : row.actor_user_id || null,
          target_user_id: userId,
          entity_id: crypto.randomUUID(),
          payload_meta: {
            precomputed_alert: alert,
            retry_subscription_ids: res.failedSubIds,
          },
          attempts: 1,
          last_error: res.transientError,
          deliver_after: new Date(now.getTime() + 60000).toISOString(),
        })
        if (retryErr && retryErr.code !== '23505') {
          enqueueError = retryErr.message || res.transientError
        }
      }
    }
  }

  return { sent: totalSent, deferred: anyDeferred, transientError: enqueueError }
}

export async function processOutboxRow(supabase, appServer, row, { now = new Date() } = {}) {
  // Deferred or retry single-recipient budget alert (already scoped to target_user_id).
  if (row.event_type === 'budget_alert' && row.payload_meta?.precomputed_alert) {
    const alert = row.payload_meta.precomputed_alert
    const userId = row.target_user_id
    if (!userId) return { sent: 0, transientError: null }
    const isPersonal = alert.scope === 'personal'
    const { prefsByUser, mutedByUser, subsByUser } = await fetchUserContext(
      supabase,
      [userId],
      isPersonal ? null : alert.group_id
    )
    const recipients = filterRecipients({
      eventType: 'budget_alert',
      actorUserId: isPersonal ? null : row.actor_user_id || null,
      candidateUserIds: [userId],
      preferencesByUser: prefsByUser,
      mutedByUser,
      isPersonalScope: isPersonal,
    })
    if (recipients.length === 0) return { sent: 0, transientError: null }
    const payload = buildNotificationPayload(
      {
        eventType: 'budget_alert',
        scope: alert.scope,
        groupId: alert.group_id,
        groupName: alert.group_name,
        currencyCode: alert.currency_code || 'EUR',
        categoryKey: alert.category_key,
        categoryName: alert.category_name,
        spentAmount: Number(alert.spent_amount),
        limitAmount: Number(alert.limit_amount),
        thresholdPct: Number(alert.threshold_pct),
        actualPct: Number(alert.actual_pct),
      },
      prefsByUser[userId]?.content_privacy || 'private'
    )
    const res = await deliverToUser({
      supabase,
      appServer,
      userId,
      subs: subsByUser[userId] || [],
      payload,
      retrySubscriptionIds: row.payload_meta?.retry_subscription_ids || null,
    })
    return { sent: res.sent, transientError: res.transientError, retrySubscriptionIds: res.failedSubIds }
  }

  if (row.event_type === 'budget_alert') {
    return processBudgetAlertsForGroup(supabase, appServer, row, { now })
  }

  if (row.event_type === 'test_push') {
    if (!row.target_user_id) return { sent: 0, transientError: null }
    const { subsByUser } = await fetchUserContext(supabase, [row.target_user_id], null)
    const payload = buildNotificationPayload({ eventType: 'test_push' }, 'private')
    const res = await deliverToUser({
      supabase,
      appServer,
      userId: row.target_user_id,
      subs: subsByUser[row.target_user_id] || [],
      payload,
      retrySubscriptionIds: row.payload_meta?.retry_subscription_ids || null,
    })
    return { sent: res.sent, transientError: res.transientError, retrySubscriptionIds: res.failedSubIds }
  }

  const resolved =
    row.event_type === 'payment_recorded'
      ? await resolvePaymentEvent(supabase, row)
      : await resolveBillEvent(supabase, row)

  if (resolved.skip) return { sent: 0, transientError: null }

  // If this row was already split out for a single recipient (quiet hours or retry), target only them.
  const candidates = row.target_user_id
    ? resolved.candidateUserIds.filter((id) => id === row.target_user_id)
    : resolved.candidateUserIds

  if (candidates.length === 0) return { sent: 0, transientError: null }

  const { prefsByUser, mutedByUser, tzByUser, subsByUser } = await fetchUserContext(
    supabase,
    candidates,
    resolved.groupId
  )
  const recipients = filterRecipients({
    eventType: row.event_type,
    actorUserId: row.actor_user_id,
    candidateUserIds: candidates,
    preferencesByUser: prefsByUser,
    mutedByUser,
    isPersonalScope: resolved.isPersonalScope,
  })

  let totalSent = 0
  let lastTransientError = null
  let retrySubscriptionIds = null

  for (const userId of recipients) {
    const prefs = prefsByUser[userId]
    const tz = tzByUser[userId]
    const isQuiet =
      prefs?.quiet_hours_enabled && isInQuietHours(now, tz, prefs.quiet_hours_start, prefs.quiet_hours_end)
    // For one person from the start, so the row itself waits: another for the
    // same person would count as a duplicate of it.
    if (isQuiet && row.event_type === 'picked_as_you') {
      return { sent: 0, transientError: null, deferUntil: nextQuietHoursEnd(now, tz, prefs.quiet_hours_start, prefs.quiet_hours_end) }
    }
    if (isQuiet && !row.target_user_id) {
      const deliverAt = nextQuietHoursEnd(now, tz, prefs.quiet_hours_start, prefs.quiet_hours_end)
      const { error: deferErr } = await supabase.from('push_outbox').insert({
        event_type: row.event_type,
        group_id: row.group_id,
        actor_user_id: row.actor_user_id,
        target_user_id: userId,
        entity_id: row.entity_id,
        payload_meta: row.payload_meta || {},
        deliver_after: deliverAt.toISOString(),
      })
      if (deferErr && deferErr.code !== '23505') {
        lastTransientError = deferErr.message || 'defer error'
      }
      continue
    }

    const payload = buildNotificationPayload(
      resolved.buildEventForUser(userId),
      prefs?.content_privacy || 'private'
    )
    const res = await deliverToUser({
      supabase,
      appServer,
      userId,
      subs: subsByUser[userId] || [],
      payload,
      retrySubscriptionIds: row.target_user_id ? row.payload_meta?.retry_subscription_ids || null : null,
    })
    totalSent += res.sent

    if (res.transientError) {
      if (!row.target_user_id) {
        // Multi-recipient broadcast row: split ONLY the failed recipient (and
        // their failed subscription(s)) into a per-recipient retry row so we
        // never re-send duplicates to recipients who already succeeded.
        const { error: retryErr } = await supabase.from('push_outbox').insert({
          event_type: row.event_type,
          group_id: row.group_id,
          actor_user_id: row.actor_user_id,
          target_user_id: userId,
          entity_id: row.entity_id,
          payload_meta: {
            ...(row.payload_meta || {}),
            retry_subscription_ids: res.failedSubIds,
          },
          attempts: 1,
          last_error: res.transientError,
          deliver_after: new Date(now.getTime() + 60000).toISOString(),
        })
        if (retryErr && retryErr.code !== '23505') {
          lastTransientError = retryErr.message || res.transientError
        }
      } else {
        lastTransientError = res.transientError
        retrySubscriptionIds = res.failedSubIds
      }
    }
  }

  return { sent: totalSent, transientError: lastTransientError, retrySubscriptionIds }
}

export async function drainOutboxRows(supabase, appServer, rows, { now = () => new Date() } = {}) {
  let sent = 0
  let processed = 0

  for (const row of rows || []) {
    try {
      const currentNow = now()
      const result = await processOutboxRow(supabase, appServer, row, { now: currentNow })
      sent += result.sent || 0

      if (result.deferUntil) {
        await supabase
          .from('push_outbox')
          .update({ locked_at: null, deliver_after: result.deferUntil.toISOString() })
          .eq('id', row.id)
      } else if (result.transientError && (row.attempts || 0) + 1 < MAX_ATTEMPTS) {
        const backoffMs = Math.min(30 * 60000, 60000 * Math.pow(2, row.attempts || 0))
        const nextPayloadMeta =
          Array.isArray(result.retrySubscriptionIds) && result.retrySubscriptionIds.length > 0
            ? { ...(row.payload_meta || {}), retry_subscription_ids: result.retrySubscriptionIds }
            : row.payload_meta || {}
        await supabase
          .from('push_outbox')
          .update({
            attempts: (row.attempts || 0) + 1,
            last_error: result.transientError,
            locked_at: null,
            payload_meta: nextPayloadMeta,
            deliver_after: new Date(currentNow.getTime() + backoffMs).toISOString(),
          })
          .eq('id', row.id)
      } else {
        await supabase
          .from('push_outbox')
          .update({
            attempts: (row.attempts || 0) + 1,
            last_error: result.transientError || null,
            processed_at: currentNow.toISOString(),
          })
          .eq('id', row.id)
        processed += 1
      }
    } catch (rowErr) {
      const currentNow = now()
      const msg = String(rowErr?.message || 'dispatch error').slice(0, 200)
      const nextAttempts = (row.attempts || 0) + 1
      await supabase
        .from('push_outbox')
        .update({
          attempts: nextAttempts,
          last_error: msg,
          locked_at: null,
          ...(nextAttempts >= MAX_ATTEMPTS
            ? { processed_at: currentNow.toISOString() }
            : { deliver_after: new Date(currentNow.getTime() + 60000 * nextAttempts).toISOString() }),
        })
        .eq('id', row.id)
    }
  }

  return { processed, sent }
}
