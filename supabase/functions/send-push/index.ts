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
import { drainOutboxRows } from './dispatch.js'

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

    const { processed, sent } = await drainOutboxRows(supabase, appServer, rows || [])

    return jsonResponse({ ok: true, claimed: (rows || []).length, processed, sent })
  } catch (err) {
    console.error('send-push failed:', err?.message || 'unknown error')
    return jsonResponse({ error: 'Push dispatch failed' }, 500)
  }
})
