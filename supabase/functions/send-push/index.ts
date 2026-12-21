// Supabase Edge Function: send-push
// Drains due rows from public.push_outbox (via service-role RPC
// public.claim_push_outbox) and delivers RFC 8291/8292 encrypted Web Push
// notifications using Web Crypto (@negrel/webpush).
//
// Auth modes (verify_jwt = false in supabase/config.toml):
// 1. Worker / pg_cron: `x-push-worker-secret` matches PUSH_WORKER_SECRET
//    (constant-time compare) -> processes up to 50 due outbox rows.
// 2. Interactive test push: `Authorization: Bearer <user_jwt>` verified via
//    supabase.auth.getUser(token) -> processes ONLY that user's pending
//    `test_push` row.

import * as webpush from '@negrel/webpush'
import { createClient } from '@supabase/supabase-js'
import {
  buildNotificationPayload,
  filterRecipients,
  isInQuietHours,
  nextQuietHoursEnd,
} from './payload.js'

const MAX_ATTEMPTS = 5

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-push-worker-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })
}

function constantTimeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || b.length === 0) {
    return false
  }
  const enc = new TextEncoder()
  const bufA = enc.encode(a)
  const bufB = enc.encode(b)
  if (bufA.length !== bufB.length) return false
  let diff = 0
  for (let i = 0; i < bufA.length; i += 1) {
    diff |= bufA[i] ^ bufB[i]
  }
  return diff === 0
}

function base64UrlToBytes(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4)
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
  return bytes
}

function bytesToBase64Url(bytes) {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// Builds a JWK-compatible VAPID keypair for @negrel/webpush from standard
// base64url VAPID public (65-byte uncompressed EC point) and private (32-byte d) keys.
async function buildAppServer() {
  const pubKey = (Deno.env.get('VAPID_PUBLIC_KEY') || '').trim()
  const privKey = (Deno.env.get('VAPID_PRIVATE_KEY') || '').trim()
  const subject = (Deno.env.get('VAPID_SUBJECT') || 'mailto:notifications@spesa.app').trim()

  if (!pubKey || !privKey) {
    throw new Error('VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY secrets must be set')
  }

  const pubBytes = base64UrlToBytes(pubKey)
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid VAPID_PUBLIC_KEY format (expected 65-byte uncompressed P-256 key)')
  }
  const x = bytesToBase64Url(pubBytes.slice(1, 33))
  const y = bytesToBase64Url(pubBytes.slice(33, 65))

  const exportedKeys = {
    publicKey: { kty: 'EC', crv: 'P-256', x, y, ext: true },
    privateKey: { kty: 'EC', crv: 'P-256', x, y, d: privKey, ext: true },
  }

  const vapidKeys = await webpush.importVapidKeys(exportedKeys, { extractable: false })
  return webpush.ApplicationServer.new({
    contactInformation: subject,
    vapidKeys,
  })
}

function createServiceSupabase() {
  const url = Deno.env.get('SUPABASE_URL') || ''
  const secretKey =
    Deno.env.get('SUPABASE_SECRET_KEY') ||
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
    ''
  if (!url || !secretKey) {
    throw new Error('Supabase URL / secret key environment variables are missing')
  }
  return createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

async function fetchUserContext(supabase, userIds, groupId) {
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

async function deliverToUser({ supabase, appServer, userId, subs, payload }) {
  if (!subs || subs.length === 0) return { sent: 0, transientError: null }
  let sent = 0
  let transientError = null
  const encoded = JSON.stringify(payload)

  for (const sub of subs) {
    try {
      const subscriber = appServer.subscribe({
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      })
      await subscriber.pushTextMessage(encoded, {})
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
        await supabase
          .from('push_subscriptions')
          .update({ last_error_at: new Date().toISOString() })
          .eq('id', sub.id)
      }
    }
  }

  return { sent, transientError, userId }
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
  if (totalAmount <= 0) return { skip: true }

  const itemIds = (items || []).map((i) => i.id)
  const { data: shares } = itemIds.length > 0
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
  const { data: profiles } = profileIds.length > 0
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

async function processBudgetAlertsForGroup(supabase, appServer, row) {
  const { data: alerts, error } = await supabase.rpc('evaluate_group_budget_alerts', {
    p_group_id: row.group_id,
  })
  if (error) throw error
  if (!alerts || alerts.length === 0) return { sent: 0, deferred: false }

  const now = new Date()
  let totalSent = 0
  let anyDeferred = false

  for (const alert of alerts) {
    const isPersonal = alert.scope === 'personal'
    const candidateUserIds = [alert.target_user_id].filter(Boolean)
    const { prefsByUser, mutedByUser, tzByUser, subsByUser } = await fetchUserContext(
      supabase,
      candidateUserIds,
      isPersonal ? null : alert.group_id
    )
    const recipients = filterRecipients({
      eventType: 'budget_alert',
      actorUserId: null,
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
        await supabase.from('push_outbox').insert({
          event_type: 'budget_alert',
          group_id: isPersonal ? null : alert.group_id,
          target_user_id: userId,
          entity_id: crypto.randomUUID(),
          payload_meta: { precomputed_alert: alert },
          deliver_after: deliverAt.toISOString(),
        })
        anyDeferred = true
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
    }
  }

  return { sent: totalSent, deferred: anyDeferred }
}

async function processOutboxRow(supabase, appServer, row) {
  const now = new Date()

  // Deferred single-recipient notification (already scoped to target_user_id after quiet hours).
  if (row.event_type === 'budget_alert' && row.payload_meta?.precomputed_alert) {
    const alert = row.payload_meta.precomputed_alert
    const userId = row.target_user_id
    if (!userId) return { sent: 0 }
    const isPersonal = alert.scope === 'personal'
    const { prefsByUser, mutedByUser, subsByUser } = await fetchUserContext(
      supabase,
      [userId],
      isPersonal ? null : alert.group_id
    )
    const recipients = filterRecipients({
      eventType: 'budget_alert',
      candidateUserIds: [userId],
      preferencesByUser: prefsByUser,
      mutedByUser,
      isPersonalScope: isPersonal,
    })
    if (recipients.length === 0) return { sent: 0 }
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
    const res = await deliverToUser({ supabase, appServer, userId, subs: subsByUser[userId] || [], payload })
    return { sent: res.sent, transientError: res.transientError }
  }

  if (row.event_type === 'budget_alert') {
    return processBudgetAlertsForGroup(supabase, appServer, row)
  }

  if (row.event_type === 'test_push') {
    if (!row.target_user_id) return { sent: 0 }
    const { subsByUser } = await fetchUserContext(supabase, [row.target_user_id], null)
    const payload = buildNotificationPayload({ eventType: 'test_push' }, 'private')
    const res = await deliverToUser({
      supabase,
      appServer,
      userId: row.target_user_id,
      subs: subsByUser[row.target_user_id] || [],
      payload,
    })
    return { sent: res.sent, transientError: res.transientError }
  }

  const resolved =
    row.event_type === 'payment_recorded'
      ? await resolvePaymentEvent(supabase, row)
      : await resolveBillEvent(supabase, row)

  if (resolved.skip) return { sent: 0 }

  // If this row was already split out for a single quiet-hours recipient, target only them.
  const candidates = row.target_user_id
    ? resolved.candidateUserIds.filter((id) => id === row.target_user_id)
    : resolved.candidateUserIds

  if (candidates.length === 0) return { sent: 0 }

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

  for (const userId of recipients) {
    const prefs = prefsByUser[userId]
    const tz = tzByUser[userId]
    if (
      !row.target_user_id &&
      prefs?.quiet_hours_enabled &&
      isInQuietHours(now, tz, prefs.quiet_hours_start, prefs.quiet_hours_end)
    ) {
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
    })
    totalSent += res.sent
    if (res.transientError) lastTransientError = res.transientError
  }

  return { sent: totalSent, transientError: lastTransientError }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  try {
    const supabase = createServiceSupabase()
    const workerSecret = (Deno.env.get('PUSH_WORKER_SECRET') || '').trim()
    const providedSecret = (req.headers.get('x-push-worker-secret') || '').trim()

    let isWorker = false
    let callerUserId = null

    if (workerSecret && constantTimeEquals(providedSecret, workerSecret)) {
      isWorker = true
    } else {
      const authHeader = req.headers.get('authorization') || ''
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
      if (!token) return jsonResponse({ error: 'Unauthorized' }, 401)
      const { data: userData, error: userErr } = await supabase.auth.getUser(token)
      if (userErr || !userData?.user?.id) {
        return jsonResponse({ error: 'Unauthorized' }, 401)
      }
      callerUserId = userData.user.id
    }

    const body = await req.json().catch(() => ({}))
    const appServer = await buildAppServer()

    const { data: rows, error: claimError } = await supabase.rpc('claim_push_outbox', {
      p_limit: isWorker ? 50 : 1,
      p_only_id: isWorker ? null : body?.test_outbox_id || null,
      p_only_user_id: isWorker ? null : callerUserId,
    })
    if (claimError) throw claimError

    let sent = 0
    let processed = 0

    for (const row of rows || []) {
      try {
        const result = await processOutboxRow(supabase, appServer, row)
        sent += result.sent || 0

        if (result.transientError && (row.attempts || 0) + 1 < MAX_ATTEMPTS) {
          const backoffMs = Math.min(30 * 60000, 60000 * Math.pow(2, row.attempts || 0))
          await supabase
            .from('push_outbox')
            .update({
              attempts: (row.attempts || 0) + 1,
              last_error: result.transientError,
              locked_at: null,
              deliver_after: new Date(Date.now() + backoffMs).toISOString(),
            })
            .eq('id', row.id)
        } else {
          await supabase
            .from('push_outbox')
            .update({
              attempts: (row.attempts || 0) + 1,
              last_error: result.transientError || null,
              processed_at: new Date().toISOString(),
            })
            .eq('id', row.id)
          processed += 1
        }
      } catch (rowErr) {
        const msg = String(rowErr?.message || 'dispatch error').slice(0, 200)
        const nextAttempts = (row.attempts || 0) + 1
        await supabase
          .from('push_outbox')
          .update({
            attempts: nextAttempts,
            last_error: msg,
            locked_at: null,
            ...(nextAttempts >= MAX_ATTEMPTS
              ? { processed_at: new Date().toISOString() }
              : { deliver_after: new Date(Date.now() + 60000 * nextAttempts).toISOString() }),
          })
          .eq('id', row.id)
      }
    }

    return jsonResponse({ ok: true, claimed: (rows || []).length, processed, sent })
  } catch (err) {
    console.error('send-push failed:', err?.message || 'unknown error')
    return jsonResponse({ error: 'Push dispatch failed' }, 500)
  }
})
