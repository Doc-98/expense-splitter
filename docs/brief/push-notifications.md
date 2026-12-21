# Push Notifications (Web Push for PWA)

**Branch:** `feat/push-notifications` · **Implements:** Antigravity · **Black-box tests:** Claude · **Cross-review:** Claude
**Areas:** PWA / Service Worker (`vite.config.js`, `src/sw.js`), Supabase (migration, `schema.sql`, `db-checks`, Edge Function, `config.toml`), `src/lib`, `src/components`, `src/pages/Settings.jsx`, `src/components/GroupGeneralSection.jsx`, `docs/design-system/`
**Claimed shared files:** `vite.config.js`, `src/sw.js`, `src/App.jsx`, `src/lib/signOut.js`, `src/lib/appVersion.js` (`WHATS_NEW`), `src/pages/Settings.jsx`, `src/components/GroupGeneralSection.jsx`, `src/components/icons.jsx`, `src/styles/pages/settings.css`, `supabase/schema.sql`, `supabase/db-checks/cases.sh`, `docs/design-system/`, `README.md`, `.env.example`, `package.json`
**Status:** **Approved by owner (2026-12-21, recorded on #77)** — all Q1–Q10 recommendations confirmed.

---

## Goal

Today Spesa updates live via Supabase Realtime only while the app is open. After this change, signed-in users who opt in can receive native OS **Web Push** notifications on desktop, Android, and installed iOS/iPadOS Home-Screen PWAs for new bills, recorded payments, scheduled subscriptions, and monthly budget crossings — with lock-screen content privacy (minimal by default), per-user quiet hours in their `profiles.time_zone`, per-group mute, automatic cleanup on sign-out, and graceful degradation for self-hosted deployments without VAPID keys.

---

## Decisions already made (#77)

- **Events in v1 (Q1):** 4 opt-in event types — new bills, recorded payments, recurring bills generated, and budget alerts (80% and 100% monthly crossings for personal `spending_thresholds` and enabled shared `group_budgets`). *(Rejected: bills+payments only; bill edits/deletes/member events.)*
- **Bill debounce & import guard (Q2):** 2-minute outbox debounce (`public.push_outbox`), extended up to 10 minutes while items are being added; skips deleted/`€0.00` bills and bills backdated > 24 hours. *(Rejected: synchronous per-row webhook; manual "Notify group" button.)*
- **Preferences scope (Q3):** Account-level **Settings → Notifications** (this-device enable/disable, subscribed devices list, 4 event toggles, lock-screen privacy toggle, quiet hours, "Send test notification") plus a personal **"Mute notifications for this group"** toggle in Group Settings → General. *(Rejected: account-level only.)*
- **Quiet hours (Q4):** Opt-in quiet hours (off by default, default window `22:00`–`08:00` in the user's `profiles.time_zone`, fallback `'Europe/Rome'`); events queued during quiet hours are held and delivered when quiet hours end. *(Rejected: rely solely on OS Do Not Disturb.)*
- **Lock-screen privacy default (Q5):** **`'private'`** (minimal) by default — omits bill titles, item names, categories, and amounts from the push payload; toggleable to **`'detailed'`**. *(Rejected: detailed by default.)*
- **Recipients (Q6):** Never notify the actor (except their own personal budget alerts and scheduled subscriptions); new bills → active real members involved (payers + sharers); payments → other party; recurring bills → active real split members + payer; budget alerts → owner (personal) or active real members (enabled shared `group_budgets`). *(Rejected: notify all active group members for every event.)*
- **Opt-in UX (Q7):** **Settings → Notifications only** in v1 (no floating banner; never auto-prompt `Notification.requestPermission()` on page load; inline iOS Share → Add to Home Screen instructions on non-standalone iOS Safari). *(Rejected: floating banner on join/bill create.)*
- **Edge Function & worker auth (Q8):** `supabase/functions/send-push/index.ts` using `jsr:@negrel/webpush` (Web Crypto RFC 8291/8292) with `verify_jwt = false` in `supabase/config.toml`; cron/worker calls authenticate via dedicated `PUSH_WORKER_SECRET` (Vault + Edge Function Secret); interactive "Send test notification" authenticates via the caller's user JWT and only dispatches their own `test_push` row. *(Rejected: legacy `npm:web-push`; storing `service_role`/`sb_secret` in Vault.)*
- **Deployment & self-hosters (Q9):** Owner sets live VAPID keys, Vercel `VITE_VAPID_PUBLIC_KEY`, Supabase secrets/Vault, `pg_net`, and deploys `send-push`. Missing `VITE_VAPID_PUBLIC_KEY` degrades cleanly.
- **Parallel SW coordination (Q10):** Push owns `vite.config.js` (`injectManifest`) and `src/sw.js` (+ `src/swPush.js`); Offline drafts & sync uses foreground replay.

---

## Behaviour

### B1. Custom Service Worker (`vite.config.js`, `src/sw.js`, `src/swPush.js`)
1. `vite.config.js` configures `VitePWA` with `strategies: 'injectManifest'`, `srcDir: 'src'`, `filename: 'sw.js'`, `registerType: 'prompt'`, and `injectManifest.globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,webmanifest,woff2}']`.
2. `src/sw.js` calls `clientsClaim()`, `cleanupOutdatedCaches()`, `precacheAndRoute(self.__WB_MANIFEST)`, registers a `NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/assets\//] })`, listens for `{ type: 'SKIP_WAITING' }` messages to call `self.skipWaiting()` (never calling `skipWaiting()` unconditionally at top-level so `"Reload to update"` stays intact), and calls `registerPushHandlers(self)`.
3. On `push`, `handlePushEvent(swSelf, event)` parses JSON payload `{ title, body, url, tag, icon }` (falling back cleanly if text or invalid JSON) and shows a notification via `swSelf.registration.showNotification(title, { body, icon: '/icon-192.png', tag, data: { url: sanitizeNotificationUrl(url) } })`.
4. On `notificationclick`, `handleNotificationClick(swSelf, event)` closes the notification, validates `url` with `sanitizeNotificationUrl(url)` (must start with `/` and not `//`; external/invalid URLs fall back to `'/'`), focuses an existing same-origin window client and posts `{ type: 'PUSH_NAVIGATE', url }`, or opens a new window via `clients.openWindow(url)` if none is open.
5. `src/App.jsx` (`Shell`) listens for `navigator.serviceWorker` `message` events with `type === 'PUSH_NAVIGATE'` and navigates via React Router `navigate(safeUrl)`.

### B2. Database Schema, RLS & RPCs (`supabase/migrations/*_push_notifications.sql`, `supabase/schema.sql`)
1. **`public.push_subscriptions`:**
   - Columns: `id uuid PK`, `user_id uuid not null references auth.users(id) on delete cascade`, `endpoint text not null unique` (`CHECK (endpoint ~ '^https://.+')`), `p256dh text not null` (non-blank), `auth text not null` (non-blank), `device_label text not null default 'Browser'` (non-blank), `created_at timestamptz not null default now()`, `last_used_at timestamptz`, `last_error_at timestamptz`.
   - RLS enabled (`to authenticated`): owner-only `SELECT`, `INSERT`, `UPDATE`, `DELETE` (`user_id = (select auth.uid())`, with `WITH CHECK`). `anon` revoked.
2. **`public.notification_preferences`:**
   - Columns: `user_id uuid PK references auth.users(id) on delete cascade`, `bills_enabled boolean not null default true`, `payments_enabled boolean not null default true`, `subscriptions_enabled boolean not null default true`, `budget_alerts_enabled boolean not null default true`, `content_privacy text not null default 'private'` (`CHECK (content_privacy in ('private', 'detailed'))`), `quiet_hours_enabled boolean not null default false`, `quiet_hours_start time not null default time '22:00'`, `quiet_hours_end time not null default time '08:00'`, `updated_at timestamptz not null default now()`.
   - RLS enabled (`to authenticated`): owner-only `SELECT`, `INSERT`, `UPDATE`, `DELETE` (`user_id = (select auth.uid())`). `anon` revoked.
3. **`public.group_notification_settings`:**
   - Columns: `user_id uuid not null references auth.users(id) on delete cascade`, `group_id uuid not null references public.groups(id) on delete cascade`, `muted boolean not null default false`, `updated_at timestamptz not null default now()`, `PRIMARY KEY (user_id, group_id)`.
   - RLS enabled (`to authenticated`): `SELECT`/`DELETE` own rows (`user_id = (select auth.uid())`); `INSERT`/`UPDATE` own rows AND `private.is_group_member(group_id)`.
4. **`public.push_outbox` & `public.budget_alert_sent`:**
   - Internal server tables in `public` with **RLS enabled, zero permissive policies, and `REVOKE ALL FROM public, anon, authenticated`** (completely inaccessible through the Data API; readable/writable only by `postgres` / `SECURITY DEFINER` triggers / service-role Edge Function).
   - `push_outbox` columns: `id`, `event_type` (`'bill_created' | 'payment_recorded' | 'recurring_bill_created' | 'budget_alert' | 'test_push'`), `group_id`, `actor_user_id`, `target_user_id`, `entity_id`, `payload_meta jsonb`, `deliver_after timestamptz`, `attempts int`, `last_error text`, `locked_at timestamptz`, `processed_at timestamptz`, `created_at timestamptz`. Partial unique index coalesces pending rows per `(event_type, entity_id, coalesce(target_user_id, zero_uuid))`.
   - `budget_alert_sent` enforces uniqueness per `(user_id, scope, coalesce(scope_id, zero_uuid), category_key, month_key, threshold_pct)` (`threshold_pct in (80, 100)`).
5. **Public RPCs (`SECURITY DEFINER`, `auth.uid()` required, `anon` revoked):**
   - `public.upsert_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_device_label text default 'Browser') returns uuid`: validates inputs, upserts on `endpoint` (safely reassigning `user_id = auth.uid()` if another account previously used the same browser endpoint), clears `last_error_at`, returns `id`.
   - `public.enqueue_test_push() returns uuid`: verifies `auth.uid() is not null`, verifies caller has at least one row in `push_subscriptions` (else raises error), rate-limits to 1 test push per 30 seconds per user, inserts `'test_push'` into `push_outbox` with `target_user_id = auth.uid()`, `deliver_after = now()`, and returns the outbox row `id`.
6. **Triggers & Cron (`private` schema, `EXECUTE` revoked from `public, anon, authenticated`):**
   - `AFTER INSERT ON bills` → `private.enqueue_bill_push()`:
     - If `new.recurring_bill_id is not null`: enqueues `'recurring_bill_created'` with `deliver_after = now()`.
     - Else if group is NOT personal AND `new.created_at >= now() - interval '24 hours'`: enqueues `'bill_created'` with `deliver_after = now() + interval '2 minutes'`.
     - If `new.created_at >= now() - interval '24 hours'` (including personal groups): enqueues a coalesced `'budget_alert'` check for `group_id` with `deliver_after = now() + interval '2 minutes'` when the group has enabled `group_budgets` or any active member has `spending_thresholds`.
   - `AFTER INSERT OR UPDATE OR DELETE ON items` → `private.bump_bill_push_debounce()`:
     - Extends pending `'bill_created'` row's `deliver_after` to `least(created_at + interval '10 minutes', now() + interval '2 minutes')` while user is actively adding/editing items.
     - Enqueues/bumps `'budget_alert'` check for the item's bill's `group_id` if the bill is within 24 hours and relevant budgets exist.
   - `AFTER INSERT ON payments` → `private.enqueue_payment_push()`:
     - If group is NOT personal AND `new.created_at >= now() - interval '24 hours'`: enqueues `'payment_recorded'` with `deliver_after = now() + interval '15 seconds'`.
   - `private.dispatch_push_outbox()`:
     - Deletes processed outbox rows older than 7 days.
     - Checks whether any unprocessed row has `deliver_after <= now()` (and not freshly locked within 5 minutes); if none, returns `false` without making any HTTP request.
     - Checks `pg_net` extension and Vault secrets `'project_url'` and `'push_worker_secret'`; if absent, returns `false` without error.
     - Calls `net.http_post` to `<project_url>/functions/v1/send-push` with header `x-push-worker-secret` and returns `true`.
   - `pg_cron` job `'dispatch-push-outbox'` scheduled `'*/2 * * * *'` calling `select private.dispatch_push_outbox()`.

### B3. Payload Formatting, Privacy, Quiet Hours & Edge Function (`supabase/functions/send-push/`)
1. Pure logic lives in `supabase/functions/send-push/payload.js` (directly unit-tested in Vitest):
   - **`isInQuietHours(nowDate, timeZone, startTimeStr, endTimeStr)`:** evaluates local wall-clock minutes in `timeZone` (falling back to `'Europe/Rome'` if null/invalid). Handles both same-day windows (e.g. `13:00`–`15:00`) and overnight windows wrapping midnight (e.g. `22:00`–`08:00`). Equal start & end means never quiet.
   - **`nextQuietHoursEnd(nowDate, timeZone, startTimeStr, endTimeStr)`:** computes the next UTC timestamp when quiet hours finish so deferred notifications wait until then.
   - **`buildNotificationPayload(event, privacyMode)`:**
     - Always returns `{ title, body, url, tag }`.
     - When `privacyMode === 'private'` (default): **never** includes money amounts, bill titles, item names, or category names:
       - `bill_created`: `title: groupName`, `body: "New bill added"`, `url: /groups/${groupId}/bills/${billId}`
       - `payment_recorded`: `title: groupName`, `body: "New payment recorded"`, `url: /groups/${groupId}/history`
       - `recurring_bill_created`: `title: groupName`, `body: "Scheduled bill added"`, `url: /groups/${groupId}/bills/${billId}`
       - `budget_alert`: `title: "Spesa"`, `body: scope === 'group' ? "${groupName} · Monthly budget update" : "Personal monthly budget update"`, `url: scope === 'group' ? /groups/${groupId}/stats : /stats`
       - `test_push`: `title: "Spesa"`, `body: "Push notifications are working on this device."`, `url: "/settings?section=notifications"`
     - When `privacyMode === 'detailed'`: formats amounts in integer-cent-safe group currency (`currencyCode`):
       - `bill_created`: `title: groupName`, `body: "${actorName} added ${billTitle} (${formattedTotal})"` (plus `" — your share ${formattedShare}"` when recipient has a positive share)
       - `payment_recorded`: `title: groupName`, `body: "${fromName} paid ${toName} ${formattedAmount}"`
       - `recurring_bill_created`: `title: groupName`, `body: "Scheduled: ${billTitle} (${formattedTotal})"`
       - `budget_alert`: `title: scope === 'group' ? groupName : "Personal budget"`, `body: thresholdPct >= 100 ? "${categoryName} reached ${formattedSpent} of ${formattedLimit} (100%)" : "${categoryName} is at ${actualPct}% (${formattedSpent} of ${formattedLimit})"`
   - **`filterRecipients({ eventType, actorUserId, candidateUserIds, preferencesByUser, mutedByUser })`:** excludes `actorUserId` (except `recurring_bill_created`, `test_push`, and personal `budget_alert`), excludes users whose corresponding event toggle is `false`, and excludes users who muted the group (for group-scoped events).
2. `supabase/functions/send-push/index.ts` (Deno, `jsr:@negrel/webpush`):
   - Authorizes either `x-push-worker-secret` (constant-time comparison against `PUSH_WORKER_SECRET`) for full outbox batch draining, OR `Authorization: Bearer <jwt>` (verified via `supabase.auth.getUser`) strictly for that user's own `test_push` outbox row. Rejects anything else with `401`.
   - Re-verifies current DB state at send time: skips deleted bills, skips `bill_created` whose total is `<= 0`, skips removed/inactive members (`group_members.active = false`), skips guests (`user_id is null`).
   - For recipients currently in quiet hours, postpones delivery for those recipients to `nextQuietHoursEnd(...)` without blocking non-quiet recipients.
   - Deletes any subscription returning HTTP `404` or `410` from the push service; retries `429`/`5xx` up to 5 attempts with backoff.
   - Never logs bill titles, amounts, display names, or full endpoints.

### B4. Client Push Library & Sign-Out (`src/lib/pushNotifications.js`, `src/lib/signOut.js`)
1. `getPushEnvironment()` reports `{ configured, supported, isIosNonStandalone, permission }` without throwing in jsdom, Safari tabs, or private mode.
2. `subscribeCurrentDevice()` checks `configured`, `supported`, and `isOnline`, requests `Notification.requestPermission()` directly in the user click flow, subscribes with `applicationServerKey: urlBase64ToUint8Array(vapidPublicKey)`, and persists via `supabase.rpc('upsert_push_subscription', ...)`.
3. `unsubscribeCurrentDevice()` gets the active `PushSubscription` from the service worker registration: when online, deletes the matching row from `push_subscriptions`; always calls `subscription.unsubscribe()` locally (even offline) so the browser push service invalidates the endpoint (`410 Gone`).
4. `signOutAndClearCaches()` invokes `unsubscribeCurrentDevice({ supabase, isOnline })` (best-effort; errors swallowed so sign-out is never blocked) **before** wiping caches and signing out of Supabase.

### B5. Settings → Notifications (`src/components/SettingsNotificationsSection.jsx`, `src/pages/Settings.jsx`)
1. Added as a section in `Settings.jsx`: `{ id: 'notifications', label: 'Notifications', Icon: BellIcon }`, deep-linkable via `/settings?section=notifications`.
2. Renders clear states without relying on colour alone (AAA 7:1 contrast, 44px touch targets):
   - Unconfigured (`!configured`): calm notice explaining push notifications aren't configured on this deployment.
   - iOS Safari non-standalone: calm notice instructing Share → *Add to Home Screen*, then reopen from home screen.
   - Unsupported browser: clear plain message.
   - Permission `'denied'`: explains notifications are blocked in browser/OS settings and cannot be re-prompted here.
   - Supported & configured:
     - **This device** action (`"Enable notifications"` / `"Turn off on this device"`) + `"Send test notification"` button when subscribed.
     - **Subscribed devices** list showing each device's label (marking `"(this device)"` when matching current endpoint) and a `"Remove"` button.
     - **What to notify you about**: 4 switches — `"New bills"`, `"Recorded payments"`, `"Scheduled subscriptions"`, `"Budget alerts"`.
     - **Lock-screen privacy**: switch / segmented control between `"Private"` (default) and `"Detailed"` with a concrete example preview line.
     - **Quiet hours**: switch `"Quiet hours"`, Start and End time pickers (`HH:MM`) when enabled, and note linking to Settings → Profile time zone.
   - All network mutations disabled when `!isOnline` with `OFFLINE_READ_ONLY_MESSAGE`.

### B6. Group Settings → Mute (`src/components/GroupNotificationToggle.jsx`, `src/components/GroupGeneralSection.jsx`)
1. On shared groups (`!isPersonal`), `GroupGeneralSection` renders `<GroupNotificationToggle groupId={groupId} />` under a `"Notifications"` section heading.
2. Not rendered on personal spaces (`isPersonal === true`).
3. Renders a `.switch` labelled `"Mute notifications for this group"`, persisted to `group_notification_settings` for `(user.id, groupId)`, with muted caption `"Only affects your account — other members won't see this."` and link to `/settings?section=notifications`.
4. Disabled offline with `OFFLINE_READ_ONLY_MESSAGE`.

### B7. Design System Sync (`src/components/icons.jsx`, `docs/design-system/`)
1. Add `BellIcon` (24×24, 2px round-capped stroke, `currentColor`, `aria-hidden="true"`) to `src/components/icons.jsx`.
2. Mirror the icon count & details in `docs/design-system/assets/Icons/README.md` (33 icons) and `docs/design-system/README.md`, and keep `src/lib/contrast.test.js` and `src/lib/designSystemTokens.test.js` green.

---

## Edge cases

- **No `VITE_VAPID_PUBLIC_KEY`:** `isPushConfigured()` returns `false`; Settings shows calm "not configured" message and never calls `PushManager`.
- **iOS Safari non-standalone tab:** detected via `isIosNonStandalone`; shows Share → Add to Home Screen instructions instead of a broken button.
- **Permission `'denied'`:** UI explains how to re-enable in site/OS settings; button doesn't silently fail.
- **Shared device account switch:** `upsert_push_subscription` safely reassigns an existing browser endpoint to the newly signed-in `auth.uid()` without RLS error or leaking the previous user's row; `signOutAndClearCaches()` unsubscribes locally even offline.
- **Empty / deleted bill:** bill created at `€0.00` or deleted before `deliver_after` sends zero pushes.
- **Active item editing:** adding items bumps `deliver_after` up to max 10 min from bill creation so one receipt = one notification with the real total.
- **Bulk / backdated import:** bills/payments with `created_at < now() - interval '24 hours'` do not enqueue pushes.
- **Personal group:** manual bills/payments never enqueue `'bill_created'` / `'payment_recorded'`; personal recurring bills and personal `spending_thresholds` budget alerts still work.
- **Removed member / guest:** recipients re-checked against `group_members.active = true` and `user_id is not null` at send time; departed members and guests never receive pushes.
- **Multi-currency groups:** detailed notifications format amounts in the group's `currency_code` (e.g. `JPY`, `USD`, `EUR`), never mixing currencies in budget checks.
- **Budget dedupe:** crossing 80% twice (e.g. item edited down then up) or adding more bills after 100% sends each threshold at most once per category per calendar month (`budget_alert_sent`).
- **Quiet hours:** midnight wrap (`22:00` → `08:00`), same-day window (`13:00` → `15:00`), equal start/end (`00:00` → `00:00` = disabled), invalid/null time zone falls back to `'Europe/Rome'`.
- **`notificationclick` URL sanitization:** rejects `https://evil.example`, `//evil.example`, `javascript:...`, empty string → falls back to `'/'`.
- **SW update flow:** `SKIP_WAITING` message activates waiting SW and `clientsClaim()` triggers `controllerchange`; SW never skips waiting automatically on install.
- **Test push rate limit & auth:** `enqueue_test_push()` rejects when user has no subscriptions or called again within 30s; `send-push` rejects missing/wrong secret or JWT with `401`.
- **RLS isolation:** User A cannot SELECT, UPDATE, or DELETE User B's `push_subscriptions`, `notification_preferences`, or `group_notification_settings`; neither `anon` nor `authenticated` can access `push_outbox` or `budget_alert_sent`; non-members cannot mute a group they don't belong to.
- **Self-hoster without `pg_net` / Vault:** `private.dispatch_push_outbox()` returns `false` cleanly without throwing.

---

## Public surface (what tests may call)

- **`src/swPush.js`:**
  - `sanitizeNotificationUrl(rawUrl) → string`
  - `parsePushPayload(eventData) → { title, body, url, tag, icon }`
  - `handlePushEvent(swSelf, event) → Promise<void>`
  - `handleNotificationClick(swSelf, event) → Promise<void>`
  - `registerPushHandlers(swSelf) → void`
- **`src/lib/pushNotifications.js`:**
  - `DEFAULT_NOTIFICATION_PREFERENCES`
  - `urlBase64ToUint8Array(base64String) → Uint8Array`
  - `detectDeviceLabel(userAgent) → string`
  - `getVapidPublicKey(env?) → string`
  - `getPushEnvironment(deps?) → { configured, supported, isIosNonStandalone, permission }`
  - `getCurrentDeviceEndpoint(swContainer?) → Promise<string | null>`
  - `subscribeCurrentDevice(options) → Promise<{ id, endpoint, deviceLabel }>`
  - `unsubscribeCurrentDevice(options) → Promise<boolean>`
  - `fetchNotificationSettings(supabase, userId) → Promise<{ preferences, subscriptions }>`
  - `saveNotificationPreferences(supabase, userId, patch) → Promise<object>`
  - `removePushSubscription(supabase, subscriptionId, options?) → Promise<void>`
  - `fetchGroupMuted(supabase, userId, groupId) → Promise<boolean>`
  - `setGroupMuted(supabase, userId, groupId, muted) → Promise<boolean>`
  - `sendTestPush(supabase) → Promise<{ ok, sent?, queued? }>`
- **`supabase/functions/send-push/payload.js`:**
  - `isInQuietHours(nowDate, timeZone, startTime, endTime) → boolean`
  - `nextQuietHoursEnd(nowDate, timeZone, startTime, endTime) → Date`
  - `formatCurrencyAmount(amount, currencyCode) → string`
  - `buildNotificationPayload(event, privacyMode) → { title, body, url, tag }`
  - `filterRecipients(input) → string[]`
- **Components:**
  - `SettingsNotificationsSection` (mounted in `Settings` at `?section=notifications`; labels: `"Enable notifications"`, `"Turn off on this device"`, `"Send test notification"`, `"New bills"`, `"Recorded payments"`, `"Scheduled subscriptions"`, `"Budget alerts"`, `"Lock-screen privacy"`, `"Quiet hours"`, `"Remove"`)
  - `GroupNotificationToggle` (props: `{ groupId }`; label: `"Mute notifications for this group"`)
  - `BellIcon` in `src/components/icons.jsx`
- **Supabase:**
  - Tables: `public.push_subscriptions`, `public.notification_preferences`, `public.group_notification_settings`, `public.push_outbox`, `public.budget_alert_sent`
  - RPCs: `public.upsert_push_subscription(p_endpoint, p_p256dh, p_auth, p_device_label)`, `public.enqueue_test_push()`
  - Internal helpers: `private.dispatch_push_outbox()`

---

## Out of scope (v1)

- Email / SMS notifications.
- Bill edit/delete or member join/leave notifications.
- In-app notification inbox / history feed.
- OS app-icon badge counter (`setAppBadge`).
- Receipt photo previews in notifications.

---

## Done when

- All Behaviour + Edge cases covered by unit/component/SW/payload tests and `supabase/db-checks/cases.sh` (`fresh` + `upgrade` + double-apply idempotency).
- `npm run check` green (`oxlint --deny-warnings`, `vitest run --reporter=dot`, `vite build`, design-system sync check).
- `WHATS_NEW` (`src/lib/appVersion.js`), `README.md`, `.env.example`, and `docs/design-system/` updated in sync.
- Pushed to `feat/push-notifications` and `ready for tests: feat/push-notifications` commented on `#74`; Claude's black-box tests and cross-review resolved and folded before merge.
