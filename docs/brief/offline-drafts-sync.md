# Offline Drafts & Sync

**Branch:** `feat/offline-drafts-sync` · **Implements:** Antigravity · **Black-box tests:** Claude · **Cross-review:** Claude
**Areas:** frontend / lib / context / styles / design-system / Supabase
**Claimed shared files:** `src/lib/offlineDb.js`, `src/lib/offlineHydration.js`, `src/lib/onlineStatus.js`, `src/lib/signOut.js`, `src/context/AuthProvider.jsx`, `src/components/OfflineBanner.jsx`, `src/components/NewBillForm.jsx`, `src/pages/GroupView.jsx`, `src/pages/RecordPayment.jsx`, `src/pages/History.jsx`, `src/pages/Settings.jsx`, `src/pages/Login.jsx`, `src/lib/appVersion.js` (`WHATS_NEW`), `supabase/schema.sql`, `supabase/db-checks/cases.sh`, `docs/design-system/*`, `README.md` (`vite.config.js` / Service Worker and `src/App.jsx` are untouched).

## Goal

Section 2 (PR #89) shipped read-only offline mode so Spesa reopens offline with cached groups, bills, balances, and stats, but blocks all writes until connectivity returns. After this feature, a signed-in person without signal can create new bills and record payments in cached groups as local drafts, inspect/edit/discard unsynced drafts, see clear pending/syncing/failed indicators across the banner and group/history views, and have every draft sync automatically and idempotently the moment connectivity returns — without duplicates, lost entries, or silent balance corruption.

## Decisions already made (`#77`)

Owner approved Q1–Q8 (all Option A) on `#77` (superseding the earlier "offline drafts are for later" note):

1. **Q1 — Offline-draftable actions:** New bills (`NewBillForm`: title, optional single amount, payer, category, date, note, split members), recording payments (`RecordPayment`), and editing/discarding your own unsynced drafts. Editing/deleting already-synced bills or payments, `SettleUp` "Mark paid", receipt scanning/AI categorization, imports, `Settings`, and `GroupSettings` remain online-only. *(Rejected: offline editing of existing synced bills; new-bills-only.)*
2. **Q2 — Idempotency & atomicity:** Client-generated UUIDs (`crypto.randomUUID()`) submitted via two atomic `SECURITY DEFINER` Postgres RPCs (`create_bill_draft` and `create_payment_draft`), idempotent on `id` within the same group, with no new table columns. *(Rejected: non-atomic direct table inserts; separate `client_request_id` column.)*
3. **Q3 — Conflict & error handling:** Transient failures (offline/network/5xx) stay `'pending'` with bounded exponential backoff. Permanent failures (removed from group, missing group/member/category, validation/4xx, cross-group id conflict) stop auto-retrying, become `'failed'` (**"Needs attention"**) with a plain-English reason, and offer **Edit**, **Retry**, or **Discard** (plus **"Save as Uncategorized & retry"** when `category_missing`). *(Rejected: silent drops or silent category nulling.)*
4. **Q4 — UI states & balances:** Inline pending/failed rows in `GroupView` and `History` with icon + text badges (never colour/opacity alone); updated `OfflineBanner` showing offline draft counts, online syncing progress, and persistent `.status-error` attention trigger opening `SyncQueueSheet`; server-computed balances/stats stay authoritative with a plain note (`"Balances don't include N unsynced offline draft(s) yet."`). *(Rejected: client-side JS balance recalculation; queue modal only.)*
5. **Q5 — IndexedDB v2 & app-level sync:** Bump `spesa-offline` to version `2` adding object store `'outbox'` (keyPath `'id'`, index `'by_user'`). App-level FIFO sync engine triggered by `online` (after live JWT validation), `visibilitychange`, boot, enqueue, and manual Retry, coordinated across tabs with `navigator.locks` + `BroadcastChannel('spesa-outbox')`. `vite.config.js` / Service Worker stays untouched. *(Rejected: `injectManifest` + Background Sync API.)*
6. **Q6 — Sign-out & privacy:** When `pending + failed > 0` in `Settings` Sign out, confirm with count and offer **Cancel**, **Sync & sign out** (online with 0 failed), and **Sign out and delete drafts** (`btn-danger`). Signing out always wipes both `'snapshots'` and `'outbox'`. *(Rejected: blocking sign-out; keeping drafts post-sign-out.)*
7. **Q7 — Revoked/expired refresh token:** Strict privacy — keep immediate wipe of `'snapshots'` + `'outbox'` when `AuthProvider` detects a revoked/expired session on reconnect, and show a generic, non-identifying notice on `/login` if unsynced drafts were cleared. *(Rejected: retaining drafts on device across revoked sessions.)*
8. **Q8 — Draft timestamps & unvisited groups:** Stamp `created_at` client-side at draft creation (`new Date().toISOString()`). Offline drafting is enabled only for groups already cached locally. *(Rejected: server `now()` on sync.)*

## Behaviour

### B1. IndexedDB v2 outbox persistence & user isolation
1. `OFFLINE_DB_NAME` (`'spesa-offline'`) upgrades from version `1` to `2`, keeping `'snapshots'` intact and creating object store `'outbox'` (`keyPath: 'id'`, index `'by_user'` on `'userId'`).
2. `putOutboxEntry(entry)` returns `Promise<boolean>`: `true` only when the IndexedDB write transaction commits, `false` if IndexedDB is unavailable, blocked, or throws (quota/private mode). Draft creation **never** silently pretends to succeed when persistence fails.
3. `readOutboxEntries(userId)` returns only records where `record.userId === String(userId)`, sorted FIFO by `createdAt` ascending (tie-broken by `id` ascending). `updateOutboxEntry(userId, id, patch)` and `deleteOutboxEntry(userId, id)` verify `existing.userId === String(userId)` before mutating.
4. `deleteOfflineDataForUser(userId)` and `clearAllOfflineData()` clear records in **both** `'snapshots'` and `'outbox'`.
5. On hydration (`hydrateOutboxForUser(userId)`, also called during `hydrateOfflineCachesForUser(userId)`), any `'syncing'` entries left behind by a crashed/closed tab are reset to `'pending'` so they are retried cleanly. Switching to a different user clears in-memory outbox state first so user A's drafts never render or replay under user B.

### B2. Enqueueing, editing, and discarding drafts offline
1. **New bill offline (`NewBillForm`):**
   - Enabled offline when the group is cached (`groupId`, `userId`, `myParticipantId`, and `members` are present). Placeholder indicates offline saving (`"New bill (saved offline)"`).
   - Submitting trims `title` (rejects blank), parses optional `amountText` via `parseAmount()` (blank or `0`/invalid empty? Blank → `amount: null`; non-blank invalid/NaN shows an inline error rather than silently dropping the typed amount; valid non-zero number → `amount: Math.round(val * 100) / 100`), prevents double-submit via `submittingRef`, generates `id` (`crypto.randomUUID()`), optional `itemId` (`crypto.randomUUID()` when `amount != null`), and `createdAt` (ISO string), defaults `paidBy: myParticipantId` and `buyerIds: activeMembers.map(m => m.id)`, writes to `'outbox'`, clears inputs, and calls `onDraftSaved` to show `"Saved offline — will sync when you reconnect."`.
   - Does not navigate to `/groups/:groupId/bills/:id` while offline.
2. **Record payment offline (`RecordPayment`):**
   - Enabled offline when cached `allMembers` has at least 2 members (shows `"You're offline — this payment will save as a draft and sync when you reconnect."`; uncached groups remain disabled with `OFFLINE_READ_ONLY_MESSAGE`).
   - Validates `from`, `to` (`from !== to`), `amount > 0`, generates `id` (`crypto.randomUUID()`) and `createdAt`, writes a `'create_payment'` draft to `'outbox'`, and navigates back to `/groups/${groupId}` with `{ state: { notice: 'Payment saved offline — will sync when you reconnect.' } }`.
3. **Editing & discarding drafts:**
   - Bill drafts can be edited (`title`, `amount`, `paidBy`, `categoryId`, `date` updating `createdAt`, `note`, `buyerIds`) via `updateOutboxDraft(userId, id, patch)` or removed via `discardOutboxDraft(userId, id)`.
   - Payment drafts can be retried or discarded via `retryOutboxDraft` / `discardOutboxDraft`.
   - Editing a `'failed'` draft resets its status to `'pending'`, clears `lastError` / `lastErrorCode` / `nextRetryAt` / `attempts`, and triggers sync immediately if online.

### B3. Atomic, idempotent Postgres RPCs
1. `public.create_bill_draft(p_id, p_group_id, p_title, p_note, p_paid_by, p_category_id, p_created_at, p_item_id, p_amount, p_buyer_ids) → jsonb`:
   - Rejects unauthenticated callers (`42501`), missing `p_id`/`p_group_id` (`22023`), or non-members (`private.is_group_member(p_group_id)` false → `42501`).
   - Serializes concurrent retries of the same `p_id` via `pg_advisory_xact_lock`.
   - If a bill with `id = p_id` already exists:
     - Same `group_id`: returns `{ id: p_id, created: false }` without inserting duplicate items/shares.
     - Different `group_id`: raises `23505` (`'Bill id conflict'`) — never overwrites or leaks cross-group data.
   - Validates non-blank trimmed `p_title` (`22023`), same-group `p_paid_by` if non-null (`23503`, `detail = 'member_missing'`), same-group `p_category_id` if non-null (`23503`, `detail = 'category_missing'`), and same-group `p_buyer_ids` elements if `p_amount is not null` (`23503`, `detail = 'member_missing'`).
   - Atomically inserts into `bills` (`created_by = auth.uid()`, `created_at = coalesce(p_created_at, now())`), plus 1 row into `items` (when `p_amount is not null`, rounded to 2 decimals, `quantity = 1`, `name = trimmed_title`, `category_id = null`) and distinct `item_shares` (`shares = 1`) for `p_buyer_ids`. Returns `{ id: p_id, created: true }`.
2. `public.create_payment_draft(p_id, p_group_id, p_from_member, p_to_member, p_amount, p_created_at) → jsonb`:
   - Rejects unauthenticated (`42501`), missing args (`22023`), non-members (`42501`).
   - Serializes same `p_id` via `pg_advisory_xact_lock`. If `payments.id = p_id` already exists in `p_group_id`, returns `{ id: p_id, created: false }`; if in a different group, raises `23505` (`'Payment id conflict'`).
   - Validates `p_amount > 0`, `p_from_member <> p_to_member` (`22023`), and both members belong to `p_group_id` (`23503`, `detail = 'member_missing'`).
   - Inserts into `payments` (`created_by = auth.uid()`, `amount = round(p_amount, 2)`, `created_at = coalesce(p_created_at, now())`). Returns `{ id: p_id, created: true }`.
3. Both RPCs are `SECURITY DEFINER`, `set search_path = public`, with `EXECUTE` revoked from `public`/`anon` and granted only to `authenticated`.

### B4. Sync engine, error classification, backoff & multi-tab coordination
1. `syncOutboxForUser(userId, supabaseClient, { nowMs, force })` runs only when a live (non-`isOfflineFallback`) session matches `userId` and acquires lock `'spesa-outbox-sync'` (`navigator.locks` with `{ ifAvailable: true }`, falling back to a module-level lock when unavailable).
2. Processes `'pending'` entries FIFO (`createdAt`, `id`), skipping entries whose `nextRetryAt > nowMs` unless `force: true`.
3. On RPC success: deletes entry from `'outbox'`, notifies listeners & `BroadcastChannel('spesa-outbox')`, and emits the affected `groupId` to `subscribeOutboxSynced` listeners so mounted `GroupView` / `History` pages refetch fresh server data.
4. `classifySyncError(error)`:
   - Transient (`transient: true`, `code: 'transient'`): offline/network fetch errors (`isNetworkAuthError`), HTTP status `0`, `408`, `429`, `>= 500`, timeout. Keeps entry `'pending'`, increments `attempts`, sets `nextRetryAt = nowMs + computeBackoffMs(attempts)` (`[2000, 5000, 15000, 60000, 300000]` ms).
   - Permanent (`transient: false`):
     - `category_missing` (`details === 'category_missing'` or message matches category not found)
     - `member_missing` (`details === 'member_missing'` or message matches payer/buyer/member not found)
     - `forbidden` (Postgres `42501` / HTTP `403` / not a member)
     - `conflict` (Postgres `23505` / HTTP `409`)
     - `validation` (Postgres `22023` / `23514` / other `4xx`)
     Marks entry `'failed'`, stores plain-English `lastError` and `lastErrorCode`, stops auto-retrying.
5. `retryOutboxDraft(userId, id, { clearCategory })` resets a `'failed'` entry to `'pending'` (`attempts = 0`, `nextRetryAt = null`, clearing `categoryId` when `clearCategory: true`).

### B5. Pending / syncing / failed UI & sign-out privacy
1. **`OfflineBanner`:**
   - Offline, `0` drafts: `.status-offline` with `OfflineIcon` — `"You're offline — showing saved data (last updated …). New bills and payments save as drafts on this device."` (or `"no saved data on this device yet"` when `lastUpdated` is null).
   - Offline, `pending > 0` (and `failed === 0`): `.status-offline` — `"You're offline — N change(s) saved on this device. They'll sync when you reconnect."` + `"View drafts"` button.
   - Online, `syncing > 0 || pending > 0` (and `failed === 0`): `.status-offline` — `"Syncing N change(s)…"` + `"View drafts"` button.
   - Any time `failed > 0` (online or offline): `.status-error` (warning triangle + 1px `warn` border, AAA 7:1) — `"M draft(s) couldn't sync"` + `"Review"` button opening `SyncQueueSheet`.
   - Online with `0` pending/syncing/failed: renders nothing.
   - Also triggers foreground sync automatically when `isOnline && user && !session?.isOfflineFallback` on mount, `'online'`, `'visibilitychange'` (visible), and next scheduled backoff timer.
2. **Inline pending rows & balance note:**
   - `GroupView`: renders queued `'create_bill'` drafts for `groupId` in a pending section with `"Pending sync"` / `"Needs attention"` icon + text badge and dashed border; clicking opens `DraftBillSheet` (edit / retry / discard). When any draft exists for `groupId`, shows `"Balances don't include N unsynced offline draft(s) yet."` under the balance summary.
   - `History`: renders queued `'create_payment'` drafts for `groupId` with `"Pending sync"` / `"Needs attention"` badge and Retry / Discard buttons.
3. **Sign-out & revoked session:**
   - `Settings` Sign out: when `pending + failed > 0`, confirmation displays the count (`"You have N unsynced offline draft(s) on this device. Signing out will permanently delete them so nobody else can see your data."`) with **Cancel**, **Sync & sign out** (shown when `isOnline && failed === 0` — runs `syncOutboxForUser` first and aborts sign-out if any draft remains unsynced), and **Sign out and delete drafts** (`btn-danger`).
   - `AuthProvider`: if `revalidateOnOnline()` hits a non-network session revocation/expiry while `countOutboxEntries(savedUser.id).total > 0`, clears all offline data (`snapshots` + `outbox`) and writes a non-identifying sessionStorage flag (`'spesa-offline-wiped-notice'`) so `Login.jsx` displays `"You were signed out. Any unsynced offline drafts were cleared from this device."` once.

## Edge cases

- **No `indexedDB` / blocked / quota exceeded:** `putOutboxEntry` returns `false`; `enqueueBillDraft` / `enqueuePaymentDraft` return `{ ok: false, error }` and forms show `.status-error` (never lose typed input silently).
- **Double-submit offline:** `submittingRef` prevents enqueueing duplicate drafts with different UUIDs.
- **Retry after server commit (lost response):** same `p_id` hits idempotent RPC → `{ id, created: false }` and entry is deleted without creating duplicates.
- **Cross-group UUID collision / spoofing:** RPC rejects with `23505` (`'Bill id conflict'` / `'Payment id conflict'`) — never reveals or modifies another group's row.
- **Deleted category while offline:** RPC raises `23503` (`detail = 'category_missing'`); UI classifies as `category_missing` and offers **"Save as Uncategorized & retry"**, **Edit**, or **Discard**.
- **Permanently deleted guest / non-member:** RPC raises `23503` (`detail = 'member_missing'`) or `42501` → marked `'failed'` (**Needs attention**). Archived/departed members retain their `group_members` row so their FK stays valid.
- **Zero / negative / odd-cent amounts:** `create_bill_draft` allows negative bill discounts (`p_amount` rounded to 2 decimals) and blank (`null`, 0-item bill); `create_payment_draft` strictly requires `p_amount > 0` and `p_from_member <> p_to_member`.
- **Two accounts on one browser:** user A's outbox records never load, render, or replay under user B; sign-out wipes both stores completely.
- **Offline fallback session (>1h expired JWT):** queueing succeeds offline; sync waits until `AuthProvider` revalidates a live JWT. If refresh token was revoked, both stores wipe and `/login` shows the generic notice.
- **Uncached group offline:** `NewBillForm` (without `myParticipantId` / cached group) and `RecordPayment` (with `< 2` cached members) stay disabled with `OFFLINE_READ_ONLY_MESSAGE`.
- **Multiple tabs open:** `navigator.locks` prevents duplicate concurrent sync runs; `BroadcastChannel('spesa-outbox')` updates counts across tabs.
- **Online-only flows remain guarded:** `SettleUp` "Mark paid", editing/deleting synced bills & payments, receipt scan, imports, `Settings` mutations, `GroupSettings`, `JoinGroup`, `ClaimGuest` stay disabled offline.

## Public surface (what tests may call)

- `src/lib/offlineDb.js`:
  - `OFFLINE_DB_NAME` (`'spesa-offline'`), `OFFLINE_STORE_NAME` (`'snapshots'`), `OFFLINE_OUTBOX_STORE_NAME` (`'outbox'`), `OFFLINE_DB_VERSION` (`2`)
  - `putOutboxEntry(entry) → Promise<boolean>`
  - `readOutboxEntries(userId) → Promise<OutboxEntry[]>`
  - `readOutboxEntry(userId, id) → Promise<OutboxEntry | null>`
  - `updateOutboxEntry(userId, id, patch) → Promise<OutboxEntry | null>`
  - `deleteOutboxEntry(userId, id) → Promise<void>`
  - `countOutboxEntries(userId) → Promise<{ total: number, pending: number, syncing: number, failed: number }>`
  - `deleteOfflineDataForUser(userId)` & `clearAllOfflineData()` clear both `'snapshots'` and `'outbox'`
- `src/lib/offlineOutbox.js`:
  - `OFFLINE_WIPED_NOTICE_KEY` (`'spesa-offline-wiped-notice'`)
  - `OFFLINE_WIPED_NOTICE_MESSAGE` (`'You were signed out. Any unsynced offline drafts were cleared from this device.'`)
  - `enqueueBillDraft({ userId, groupId, title, amount?, note?, paidBy?, categoryId?, buyerIds?, createdAt? }) → Promise<{ ok: boolean, entry?, error? }>`
  - `enqueuePaymentDraft({ userId, groupId, fromMember, toMember, amount, createdAt? }) → Promise<{ ok: boolean, entry?, error? }>`
  - `updateOutboxDraft(userId, id, payloadPatch) → Promise<{ ok: boolean, entry?, error? }>`
  - `retryOutboxDraft(userId, id, { clearCategory? }?) → Promise<{ ok: boolean, entry?, error? }>`
  - `discardOutboxDraft(userId, id) → Promise<void>`
  - `classifySyncError(error) → { transient: boolean, code: string, message: string }`
  - `computeBackoffMs(attempts) → number`
  - `hydrateOutboxForUser(userId) → Promise<OutboxEntry[]>`
  - `clearOutboxMemoryState() → void`
  - `syncOutboxForUser(userId, supabaseClient, { nowMs?, force? }?) → Promise<{ synced: number, failed: number, pending: number, syncedGroupIds: string[] }>`
  - `subscribeOutbox(listener) → unsubscribe`
  - `subscribeOutboxSynced(listener) → unsubscribe`
  - `getOutboxSnapshot() → { userId: string | null, entries: OutboxEntry[] }`
  - `useOutboxStatus(groupId?) → { entries, allEntries, pending, syncing, failed, total, syncNow }`
- Components:
  - `src/components/OfflineBanner.jsx` — default export `<OfflineBanner />`
  - `src/components/SyncQueueSheet.jsx` — default export `<SyncQueueSheet open onClose onEditBillDraft? />`
  - `src/components/DraftBillSheet.jsx` — default export `<DraftBillSheet entry group members categories onClose />`
  - `src/components/NewBillForm.jsx` — accepts optional `onDraftSaved(entry)` prop; enabled offline when group/member context is present
  - `src/pages/RecordPayment.jsx` — enabled offline when cached `allMembers.length >= 2`
  - `src/pages/GroupView.jsx` — renders pending/failed bill drafts + balance disclaimer note
  - `src/pages/History.jsx` — renders pending/failed payment drafts
  - `src/pages/Settings.jsx` — sign-out confirmation warns when unsynced drafts exist
  - `src/pages/Login.jsx` — displays one-time wiped-drafts notice if `OFFLINE_WIPED_NOTICE_KEY` is set
- Supabase (`supabase/migrations/<UTC>_offline_draft_rpcs.sql` + `supabase/schema.sql`):
  - `public.create_bill_draft(p_id uuid, p_group_id uuid, p_title text, p_note text default null, p_paid_by uuid default null, p_category_id uuid default null, p_created_at timestamptz default null, p_item_id uuid default null, p_amount numeric default null, p_buyer_ids uuid[] default null) → jsonb`
  - `public.create_payment_draft(p_id uuid, p_group_id uuid, p_from_member uuid, p_to_member uuid, p_amount numeric, p_created_at timestamptz default null) → jsonb`

## Out of scope

- Offline editing or deleting of already-synced bills or payments.
- `SettleUp` "Mark paid" offline.
- Receipt OCR/AI scanning, AI categorization, Splitwise/CSV/bank imports offline.
- `Settings` / `GroupSettings` / `JoinGroup` / `ClaimGuest` mutations offline.
- Background Sync API or custom Service Worker (`vite.config.js` untouched).
- Client-side recalculation of simplified debts or stats from unsynced drafts.

## Done when

- Behaviour B1–B5 and all edge cases covered by Vitest tests + Docker Postgres `db-checks` (fresh, upgrade from `origin/master`, double-apply idempotency).
- `npm run check` (`oxlint --deny-warnings`, `vitest run --reporter=dot`, `vite build`, design-system sync check) passes with 0 errors and 0 warnings.
- Visual QA (`browser` subagent, light/dark × 320–1440px) verifies banner, pending/failed badges, and queue/edit sheets.
- `WHATS_NEW` in `src/lib/appVersion.js`, `README.md` (`Offline mode`), and `docs/design-system/` updated in the same commit.
- `ready for tests: feat/offline-drafts-sync` posted on `#74` for Claude's black-box tests and cross-review.
