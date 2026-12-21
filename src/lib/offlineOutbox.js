import { useCallback, useMemo, useSyncExternalStore } from 'react'
import {
  deleteOutboxEntry,
  getActiveOfflineUser,
  putOutboxEntry,
  readOutboxEntries,
  readOutboxEntry,
  updateOutboxEntry,
} from './offlineDb'
import { isNetworkAuthError } from './onlineStatus'

export const OFFLINE_WIPED_NOTICE_KEY = 'spesa-offline-wiped-notice'
export const OFFLINE_WIPED_NOTICE_MESSAGE =
  'You were signed out. Any unsynced offline drafts were cleared from this device.'

const OUTBOX_CHANNEL_NAME = 'spesa-outbox'
const OUTBOX_LOCK_NAME = 'spesa-outbox-sync'
const BACKOFF_STEPS_MS = [2_000, 5_000, 15_000, 60_000, 300_000]

let snapshot = { userId: null, entries: [] }
const listeners = new Set()
const syncedListeners = new Set()
let inFlightLocalLock = false
let broadcastChannel = null

function emitSnapshot(userId, entries) {
  snapshot = { userId: userId || null, entries: Array.isArray(entries) ? entries : [] }
  for (const listener of listeners) {
    try {
      listener(snapshot)
    } catch {
      // Never let one subscriber break others.
    }
  }
}

function emitSynced(groupIds) {
  if (!groupIds || groupIds.length === 0) return
  for (const listener of syncedListeners) {
    try {
      listener(groupIds)
    } catch {
      // Best-effort refresh notification.
    }
  }
}

function getBroadcastChannel() {
  if (broadcastChannel !== null) return broadcastChannel
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      broadcastChannel = new BroadcastChannel(OUTBOX_CHANNEL_NAME)
      broadcastChannel.onmessage = (event) => {
        const msg = event?.data
        if (!msg || typeof msg !== 'object') return
        const activeUid = snapshot.userId || getActiveOfflineUser()
        if (msg.userId && activeUid && String(msg.userId) === String(activeUid)) {
          refreshOutboxFromDb(activeUid)
          if (msg.type === 'synced' && Array.isArray(msg.groupIds) && msg.groupIds.length > 0) {
            emitSynced(msg.groupIds)
          }
        }
      }
      return broadcastChannel
    }
  } catch {
    // Private browsing or unsupported environment.
  }
  broadcastChannel = false
  return false
}

function postBroadcast(message) {
  const channel = getBroadcastChannel()
  if (!channel) return
  try {
    channel.postMessage(message)
  } catch {
    // Ignore closed channel or serialization failure.
  }
}

function generateUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  // RFC 4122 v4 fallback for environments without crypto.randomUUID.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

async function refreshOutboxFromDb(userId) {
  if (!userId) return []
  const entries = await readOutboxEntries(userId)
  const currentActive = getActiveOfflineUser()
  if (currentActive && String(currentActive) !== String(userId)) {
    return []
  }
  emitSnapshot(String(userId), entries)
  return entries
}

export function getOutboxSnapshot() {
  return snapshot
}

export function subscribeOutbox(listener) {
  getBroadcastChannel()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function subscribeOutboxSynced(listener) {
  getBroadcastChannel()
  syncedListeners.add(listener)
  return () => {
    syncedListeners.delete(listener)
  }
}

export function clearOutboxMemoryState() {
  emitSnapshot(null, [])
}

export function computeBackoffMs(attempts) {
  const n = Math.max(1, Number(attempts) || 1)
  return BACKOFF_STEPS_MS[Math.min(n - 1, BACKOFF_STEPS_MS.length - 1)]
}

export function classifySyncError(error) {
  if (!error) {
    return { transient: true, code: 'transient', message: 'Temporary connection error. Will retry automatically.' }
  }
  const status = Number(error.status)
  const pgCode = String(error.code || '')
  const details = String(error.details || error.detail || '').toLowerCase()
  const message = String(error.message || '')
  const lowerMsg = message.toLowerCase()

  if (
    isNetworkAuthError(error) ||
    status === 0 ||
    status === 408 ||
    status === 429 ||
    (Number.isFinite(status) && status >= 500) ||
    lowerMsg.includes('timeout') ||
    lowerMsg.includes('abort') ||
    lowerMsg.includes('network')
  ) {
    return {
      transient: true,
      code: 'transient',
      message: 'Connection interrupted. Will retry automatically.',
    }
  }

  if (details.includes('category_missing') || lowerMsg.includes('category not found')) {
    return {
      transient: false,
      code: 'category_missing',
      message: 'The selected category was deleted from this group.',
    }
  }

  if (
    details.includes('member_missing') ||
    lowerMsg.includes('payer not found') ||
    lowerMsg.includes('buyer not found') ||
    lowerMsg.includes('member not found')
  ) {
    return {
      transient: false,
      code: 'member_missing',
      message: 'A selected person is no longer in this group.',
    }
  }

  if (pgCode === '42501' || status === 403 || lowerMsg.includes('not a member')) {
    return {
      transient: false,
      code: 'forbidden',
      message: "You're no longer a member of this group.",
    }
  }

  if (pgCode === '23505' || status === 409 || lowerMsg.includes('conflict')) {
    return {
      transient: false,
      code: 'conflict',
      message: 'This draft conflicts with an existing record.',
    }
  }

  if (status === 401 || lowerMsg.includes('not authenticated') || lowerMsg.includes('jwt')) {
    return {
      transient: true,
      code: 'transient',
      message: 'Session is refreshing. Will retry automatically.',
    }
  }

  return {
    transient: false,
    code: 'validation',
    message: message || 'This draft could not be saved because of invalid details.',
  }
}

export async function hydrateOutboxForUser(userId) {
  if (!userId) {
    clearOutboxMemoryState()
    return []
  }
  const uid = String(userId)
  if (snapshot.userId && snapshot.userId !== uid) {
    clearOutboxMemoryState()
  }
  const entries = await readOutboxEntries(uid)
  const recovered = []
  for (const entry of entries) {
    if (entry.status === 'syncing') {
      const reset = await updateOutboxEntry(uid, entry.id, { status: 'pending' })
      recovered.push(reset || { ...entry, status: 'pending' })
    } else {
      recovered.push(entry)
    }
  }
  const activeUid = getActiveOfflineUser()
  if (activeUid && String(activeUid) !== uid) {
    return []
  }
  emitSnapshot(uid, recovered)
  return recovered
}

function normalizeRoundedAmount(value) {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  if (!Number.isFinite(num)) return NaN
  return Math.round(num * 100) / 100
}

export async function enqueueBillDraft({
  userId,
  groupId,
  title,
  amount = null,
  note = '',
  paidBy = null,
  categoryId = null,
  buyerIds = [],
  createdAt = new Date().toISOString(),
}) {
  if (!userId || !groupId) {
    return { ok: false, error: 'Missing account or group information for offline draft.' }
  }
  const trimmedTitle = String(title || '').trim()
  if (!trimmedTitle) {
    return { ok: false, error: 'Bill title is required.' }
  }
  const normalizedAmount = normalizeRoundedAmount(amount)
  if (Number.isNaN(normalizedAmount)) {
    return { ok: false, error: 'Enter a valid amount or leave it blank.' }
  }

  const now = Date.now()
  const entry = {
    id: generateUuid(),
    userId: String(userId),
    groupId: String(groupId),
    type: 'create_bill',
    payload: {
      title: trimmedTitle,
      amount: normalizedAmount,
      note: String(note || '').trim() || null,
      paidBy: paidBy || null,
      categoryId: categoryId || null,
      buyerIds: Array.isArray(buyerIds) ? Array.from(new Set(buyerIds.filter(Boolean))) : [],
      itemId: normalizedAmount !== null ? generateUuid() : null,
      createdAt: String(createdAt || new Date().toISOString()),
    },
    status: 'pending',
    attempts: 0,
    nextRetryAt: null,
    lastError: null,
    lastErrorCode: null,
    createdAt: String(createdAt || new Date().toISOString()),
    updatedAt: now,
  }

  const ok = await putOutboxEntry(entry)
  if (!ok) {
    return {
      ok: false,
      error: "Couldn't save this offline draft on your device's storage. Check available space or private-browsing settings.",
    }
  }

  await refreshOutboxFromDb(entry.userId)
  postBroadcast({ type: 'changed', userId: entry.userId, groupId: entry.groupId })
  return { ok: true, entry }
}

export async function enqueuePaymentDraft({
  userId,
  groupId,
  fromMember,
  toMember,
  amount,
  createdAt = new Date().toISOString(),
}) {
  if (!userId || !groupId) {
    return { ok: false, error: 'Missing account or group information for offline payment.' }
  }
  if (!fromMember || !toMember || fromMember === toMember) {
    return { ok: false, error: 'Choose two different people for this payment.' }
  }
  const normalizedAmount = normalizeRoundedAmount(amount)
  if (normalizedAmount === null || Number.isNaN(normalizedAmount) || normalizedAmount <= 0) {
    return { ok: false, error: 'Payment amount must be greater than zero.' }
  }

  const now = Date.now()
  const entry = {
    id: generateUuid(),
    userId: String(userId),
    groupId: String(groupId),
    type: 'create_payment',
    payload: {
      fromMember: String(fromMember),
      toMember: String(toMember),
      amount: normalizedAmount,
      createdAt: String(createdAt || new Date().toISOString()),
    },
    status: 'pending',
    attempts: 0,
    nextRetryAt: null,
    lastError: null,
    lastErrorCode: null,
    createdAt: String(createdAt || new Date().toISOString()),
    updatedAt: now,
  }

  const ok = await putOutboxEntry(entry)
  if (!ok) {
    return {
      ok: false,
      error: "Couldn't save this offline payment on your device's storage. Check available space or private-browsing settings.",
    }
  }

  await refreshOutboxFromDb(entry.userId)
  postBroadcast({ type: 'changed', userId: entry.userId, groupId: entry.groupId })
  return { ok: true, entry }
}

export async function updateOutboxDraft(userId, id, payloadPatch) {
  if (!userId || !id || !payloadPatch) {
    return { ok: false, error: 'Draft not found.' }
  }
  const existing = await readOutboxEntry(userId, id)
  if (!existing) {
    return { ok: false, error: 'Draft not found.' }
  }

  let nextPayload
  let nextCreatedAt = existing.createdAt

  if (existing.type === 'create_bill') {
    const mergedTitle = payloadPatch.title !== undefined ? String(payloadPatch.title).trim() : existing.payload.title
    if (!mergedTitle) {
      return { ok: false, error: 'Bill title is required.' }
    }
    const mergedAmount =
      payloadPatch.amount !== undefined ? normalizeRoundedAmount(payloadPatch.amount) : existing.payload.amount
    if (Number.isNaN(mergedAmount)) {
      return { ok: false, error: 'Enter a valid amount or leave it blank.' }
    }
    const mergedCreatedAt = payloadPatch.createdAt ? String(payloadPatch.createdAt) : existing.payload.createdAt
    nextCreatedAt = mergedCreatedAt
    nextPayload = {
      ...existing.payload,
      title: mergedTitle,
      amount: mergedAmount,
      note:
        payloadPatch.note !== undefined ? String(payloadPatch.note || '').trim() || null : existing.payload.note,
      paidBy: payloadPatch.paidBy !== undefined ? payloadPatch.paidBy || null : existing.payload.paidBy,
      categoryId:
        payloadPatch.categoryId !== undefined ? payloadPatch.categoryId || null : existing.payload.categoryId,
      buyerIds:
        payloadPatch.buyerIds !== undefined
          ? Array.from(new Set((payloadPatch.buyerIds || []).filter(Boolean)))
          : existing.payload.buyerIds,
      itemId: mergedAmount !== null ? existing.payload.itemId || generateUuid() : null,
      createdAt: mergedCreatedAt,
    }
  } else if (existing.type === 'create_payment') {
    const fromMember =
      payloadPatch.fromMember !== undefined ? String(payloadPatch.fromMember || '') : existing.payload.fromMember
    const toMember =
      payloadPatch.toMember !== undefined ? String(payloadPatch.toMember || '') : existing.payload.toMember
    if (!fromMember || !toMember || fromMember === toMember) {
      return { ok: false, error: 'Choose two different people for this payment.' }
    }
    const mergedAmount =
      payloadPatch.amount !== undefined ? normalizeRoundedAmount(payloadPatch.amount) : existing.payload.amount
    if (mergedAmount === null || Number.isNaN(mergedAmount) || mergedAmount <= 0) {
      return { ok: false, error: 'Payment amount must be greater than zero.' }
    }
    const mergedCreatedAt = payloadPatch.createdAt ? String(payloadPatch.createdAt) : existing.payload.createdAt
    nextCreatedAt = mergedCreatedAt
    nextPayload = {
      ...existing.payload,
      fromMember,
      toMember,
      amount: mergedAmount,
      createdAt: mergedCreatedAt,
    }
  } else {
    return { ok: false, error: 'Unsupported draft type.' }
  }

  const updated = await updateOutboxEntry(userId, id, {
    payload: nextPayload,
    createdAt: nextCreatedAt,
    status: 'pending',
    attempts: 0,
    nextRetryAt: null,
    lastError: null,
    lastErrorCode: null,
  })
  if (!updated) {
    return { ok: false, error: "Couldn't update offline draft on this device." }
  }

  await refreshOutboxFromDb(userId)
  postBroadcast({ type: 'changed', userId: String(userId), groupId: existing.groupId })
  return { ok: true, entry: updated }
}

export async function retryOutboxDraft(userId, id, { clearCategory = false } = {}) {
  if (!userId || !id) return { ok: false, error: 'Draft not found.' }
  const existing = await readOutboxEntry(userId, id)
  if (!existing) return { ok: false, error: 'Draft not found.' }

  const nextPayload =
    clearCategory && existing.type === 'create_bill'
      ? { ...existing.payload, categoryId: null }
      : existing.payload

  const updated = await updateOutboxEntry(userId, id, {
    payload: nextPayload,
    status: 'pending',
    attempts: 0,
    nextRetryAt: null,
    lastError: null,
    lastErrorCode: null,
  })
  if (!updated) return { ok: false, error: "Couldn't reset draft for retry." }

  await refreshOutboxFromDb(userId)
  postBroadcast({ type: 'changed', userId: String(userId), groupId: existing.groupId })
  return { ok: true, entry: updated }
}

export async function discardOutboxDraft(userId, id) {
  if (!userId || !id) return
  const existing = await readOutboxEntry(userId, id)
  await deleteOutboxEntry(userId, id)
  await refreshOutboxFromDb(userId)
  postBroadcast({ type: 'changed', userId: String(userId), groupId: existing?.groupId || null })
}

async function withSyncLock(fn) {
  const navLocks = typeof navigator !== 'undefined' ? navigator.locks : null
  if (navLocks && typeof navLocks.request === 'function') {
    let executed = false
    let result = null
    await navLocks.request(OUTBOX_LOCK_NAME, { ifAvailable: true }, async (lock) => {
      if (!lock) return
      executed = true
      result = await fn()
    })
    return { acquired: executed, result }
  }
  if (inFlightLocalLock) {
    return { acquired: false, result: null }
  }
  inFlightLocalLock = true
  try {
    const result = await fn()
    return { acquired: true, result }
  } finally {
    inFlightLocalLock = false
  }
}

async function replayEntry(entry, supabaseClient) {
  if (entry.type === 'create_bill') {
    const p = entry.payload || {}
    const { data, error } = await supabaseClient.rpc('create_bill_draft', {
      p_id: entry.id,
      p_group_id: entry.groupId,
      p_title: p.title,
      p_note: p.note ?? null,
      p_paid_by: p.paidBy ?? null,
      p_category_id: p.categoryId ?? null,
      p_created_at: p.createdAt || entry.createdAt,
      p_item_id: p.amount !== null && p.amount !== undefined ? p.itemId || null : null,
      p_amount: p.amount !== null && p.amount !== undefined ? p.amount : null,
      p_buyer_ids: p.amount !== null && p.amount !== undefined ? p.buyerIds || [] : null,
    })
    return { data, error }
  }
  if (entry.type === 'create_payment') {
    const p = entry.payload || {}
    const { data, error } = await supabaseClient.rpc('create_payment_draft', {
      p_id: entry.id,
      p_group_id: entry.groupId,
      p_from_member: p.fromMember,
      p_to_member: p.toMember,
      p_amount: p.amount,
      p_created_at: p.createdAt || entry.createdAt,
    })
    return { data, error }
  }
  return { data: null, error: { message: `Unsupported offline draft type: ${entry.type}`, code: '22023' } }
}

async function resolveSupabaseClient(supabaseClient) {
  if (supabaseClient) return supabaseClient
  const mod = await import('../supabaseClient')
  return mod.supabase
}

export async function syncOutboxForUser(userId, supabaseClient = null, { nowMs = Date.now(), force = false } = {}) {
  const empty = { synced: 0, failed: 0, pending: 0, syncedGroupIds: [] }
  if (!userId) return empty
  const client = await resolveSupabaseClient(supabaseClient)
  if (!client) return empty
  const uid = String(userId)

  const lockResult = await withSyncLock(async () => {
    const entries = await readOutboxEntries(uid)
    let synced = 0
    let failed = 0
    let pending = 0
    const syncedGroups = new Set()

    for (const entry of entries) {
      // Bail cleanly if user switched or signed out mid-run.
      const activeUid = getActiveOfflineUser()
      if (activeUid && String(activeUid) !== uid) break

      if (entry.status === 'failed') {
        failed++
        continue
      }

      if (!force && typeof entry.nextRetryAt === 'number' && entry.nextRetryAt > nowMs) {
        pending++
        continue
      }

      await updateOutboxEntry(uid, entry.id, { status: 'syncing' })
      await refreshOutboxFromDb(uid)

      let rpcError = null
      try {
        const res = await replayEntry(entry, client)
        rpcError = res?.error || null
      } catch (err) {
        rpcError = err
      }

      if (!rpcError) {
        await deleteOutboxEntry(uid, entry.id)
        synced++
        syncedGroups.add(entry.groupId)
        await refreshOutboxFromDb(uid)
        continue
      }

      const classified = classifySyncError(rpcError)
      if (classified.transient) {
        const nextAttempts = (entry.attempts || 0) + 1
        await updateOutboxEntry(uid, entry.id, {
          status: 'pending',
          attempts: nextAttempts,
          nextRetryAt: nowMs + computeBackoffMs(nextAttempts),
          lastError: classified.message,
          lastErrorCode: classified.code,
        })
        pending++
      } else {
        await updateOutboxEntry(uid, entry.id, {
          status: 'failed',
          attempts: (entry.attempts || 0) + 1,
          nextRetryAt: null,
          lastError: classified.message,
          lastErrorCode: classified.code,
        })
        failed++
      }
      await refreshOutboxFromDb(uid)
    }

    const syncedGroupIds = Array.from(syncedGroups)
    if (syncedGroupIds.length > 0) {
      emitSynced(syncedGroupIds)
      postBroadcast({ type: 'synced', userId: uid, groupIds: syncedGroupIds })
    } else if (synced > 0 || failed > 0) {
      postBroadcast({ type: 'changed', userId: uid })
    }
    return { synced, failed, pending, syncedGroupIds }
  })

  if (!lockResult.acquired || !lockResult.result) {
    const entries = await readOutboxEntries(uid)
    return {
      synced: 0,
      failed: entries.filter((e) => e.status === 'failed').length,
      pending: entries.filter((e) => e.status !== 'failed').length,
      syncedGroupIds: [],
    }
  }
  return lockResult.result
}

export function markOfflineDraftsWipedNotice() {
  try {
    sessionStorage.setItem(OFFLINE_WIPED_NOTICE_KEY, '1')
  } catch {
    // Ignore storage unavailability.
  }
}

export function takeOfflineDraftsWipedNotice() {
  try {
    const val = sessionStorage.getItem(OFFLINE_WIPED_NOTICE_KEY)
    if (!val) return false
    sessionStorage.removeItem(OFFLINE_WIPED_NOTICE_KEY)
    return true
  } catch {
    return false
  }
}

export function useOutboxStatus(groupId = null) {
  const snap = useSyncExternalStore(subscribeOutbox, getOutboxSnapshot, getOutboxSnapshot)

  const syncNow = useCallback(
    async ({ force = true, supabaseClient = null } = {}) => {
      const uid = snap.userId || getActiveOfflineUser()
      if (!uid) return { synced: 0, failed: 0, pending: 0, syncedGroupIds: [] }
      return syncOutboxForUser(uid, supabaseClient, { force })
    },
    [snap.userId]
  )

  return useMemo(() => {
    const allEntries = snap.entries
    const entries = groupId ? allEntries.filter((e) => e.groupId === groupId) : allEntries
    let pending = 0
    let syncing = 0
    let failed = 0
    for (const e of entries) {
      if (e.status === 'failed') failed++
      else if (e.status === 'syncing') syncing++
      else pending++
    }
    return {
      userId: snap.userId,
      entries,
      allEntries,
      pending,
      syncing,
      failed,
      total: entries.length,
      syncNow,
    }
  }, [snap.userId, snap.entries, groupId, syncNow])
}
