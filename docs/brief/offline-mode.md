# Read-Only Offline PWA Mode (Roadmap Section 2)

**Branch:** `feat/offline-read-only-mode` · **Implements:** Antigravity · **Black-box tests:** Claude
**Areas:** frontend / lib / context / styles / design-system · **Claimed shared files:** `src/App.jsx`, `src/lib/appVersion.js` (`WHATS_NEW`), `src/styles/components/feedback.css`, `src/styles/layout.css`, `docs/design-system/*`, `README.md`

## Goal

Spesa already precaches its app shell, fonts, and PDF worker via Workbox, but closing and reopening the PWA offline wipes `sessionStorage` caches and leaves the user looking at empty screens and raw network errors. After this change, reopening Spesa offline shows your last-seen groups, recent bills, visited bill details, balances, and stats from a per-user IndexedDB store, displays a clear offline banner with when the saved data was last updated, turns off adding and editing with clear messages instead of `Failed to fetch` errors, and wipes all saved offline data on sign-out.

## Decisions already made

- **Read-only offline mode:** offline shows groups, recent bills, visited bills, balances, and stats as last seen online; adding and editing are disabled with a clear message. Offline drafts (creating/editing offline and syncing later) are out of scope for this phase (#77).
- **IndexedDB storage, not `localStorage`:** avoids blocking writes and storage-size limits (#77).
- **Keyed by `user.id` and deleted on sign-out:** financial data is strictly scoped to the signed-in account and wiped on sign-out so it can never remain readable on a shared or borrowed device (#77).
- **Connectivity banner:** `useOnlineStatus()` (`navigator.onLine` + `online`/`offline` listeners) drives an offline banner in `StatusMessage` styling stating you're offline and when the saved data was **last updated** (#77).
- **Runs after Section 4a:** stats pages cache the compact per-day payloads produced by `get_group_stats` and `get_account_stats` (#77, #83, #86).

## Behaviour

### B1. Connectivity detection & offline banner
1. `useOnlineStatus()` reads `navigator.onLine` (defaulting to `true` when `navigator` is unavailable) and updates immediately on `window` `online` and `offline` events.
2. When offline, `<OfflineBanner />` renders beneath `<AppHeader />` on signed-in routes with `role="status"` and `StatusMessage` styling (1px border in its own ink, inline offline icon so state is never shown by colour alone, AAA 7:1 contrast in both light and dark themes).
3. The banner clearly tells the person they are offline (read-only) and shows when saved data was **last updated** (e.g. `You're offline — showing saved data (last updated 5 min ago). Editing is turned off until you reconnect.`), or if no data has been saved yet on this device (`You're offline — no saved data on this device yet. Reconnect to load your groups.`).
4. When online, `<OfflineBanner />` renders nothing.

### B2. Per-user IndexedDB persistence & hydration
1. All persisted data is stored in IndexedDB database `'spesa-offline'` (object store `'snapshots'`, keyed by `${userId}:${namespace}:${key}`, indexed by `userId`).
2. Whenever a signed-in user's data loads online, snapshots are saved asynchronously to IndexedDB under their `user.id` with an `updatedAt` timestamp (epoch ms):
   - Groups list (`spesa-cache-groups-list`) and personal group id (`spesa-cache-personal-group`)
   - Group views (`spesa-cache-group-view` — group metadata, members, categories, bills, per-bill personal totals, server settlement, week/month totals)
   - Visited bill details (`spesa-cache-bill-view` — bill, bill payers, items + item shares, members, categories, group `is_personal`)
   - Group payment history (`spesa-cache-group-history`)
   - Group & account stats payloads (`spesa-cache-stats-group`, `spesa-cache-stats-account`)
   - Settings/group-settings read caches (`spesa-cache-budgets`, `spesa-cache-settings-groups`, `spesa-cache-avatar-icon`, `spesa-cache-group-categories-tab`, `spesa-cache-group-roster`, `spesa-cache-group-subscriptions-tab`)
   - Profile display name (`spesa-cache-profile`)
   - Minimal offline session identity (`user: { id, email }`) so reopening the PWA offline after the 1-hour JWT access token expires still restores the user's own read-only view (while never granting server access; reconnecting immediately re-validates via `supabase.auth.getSession()`).
3. On cold app start (when `sessionStorage` is empty), once the user id is resolved, `hydrateOfflineCachesForUser(userId)` populates all registered in-memory LRU caches, `personalGroupCache`, and `displayName` strictly from records where `record.userId === userId`, and publishes the most recent `updatedAt` timestamp.
4. User isolation: records written under user A's `userId` are **never** hydrated or returned when user B signs in. Switching users clears in-memory caches before hydrating user B.
5. `Maps` and `Sets` inside cached values round-trip faithfully through IndexedDB (structured clone or explicit serialization).
6. If `indexedDB` is unavailable, blocked (e.g. strict private browsing), or throws, every IndexedDB call fails gracefully without crashing or blocking the app.

### B3. Sign-out deletes all offline data
1. `signOutAndClearCaches()` clears `personalGroupCache`, clears all LRU caches (memory + `sessionStorage`), and awaits `clearAllOfflineData()` (deleting all records in `'spesa-offline'`) **before** calling `supabase.auth.signOut()`.
2. All local caches and IndexedDB data are cleared even if `supabase.auth.signOut()` rejects or returns an error.
3. Signing out while offline still succeeds locally (falls back to `supabase.auth.signOut({ scope: 'local' })` when offline or on a network error) so someone on a shared or borrowed device can always wipe their financial data even without a connection.
4. After sign-out, reopening the app offline does **not** restore an offline session or show any previously cached financial data.

### B4. Offline reading experience & automatic reconnect
1. While offline, pages with hydrated data (`Groups`, `GroupView`, `BillView`, `SettleUp`, `History`, `GroupStats`, `AccountStats`, `GroupGraphs`, `AccountGraphs`, `GroupBudgetsSection`, and read-only Settings / GroupSettings tabs) display their cached data cleanly and **do not** show raw `Failed to fetch` / `NetworkError` banners over the cached view.
2. While offline, pages whose data was never cached on this device (for example, a bill or group never opened online, or a first-ever visit offline) show a clear, plain-language offline message (e.g. `"You're offline and this bill isn't saved on this device yet. Reconnect to load it."`) rather than a raw fetch error or permanent loading skeleton.
3. While offline, period switching and filtering on cached `GroupView`, `GroupStats`, `AccountStats`, `GroupGraphs`, `AccountGraphs`, and local BillView Share / Export CSV continue to work normally on the cached data.
4. When connectivity returns (`offline` → `online`), active pages automatically trigger a fresh reload (and `AuthProvider` re-validates the session if it booted from an offline fallback).

### B5. Graceful offline write guards
1. Every write/mutation control is disabled when offline, and every write handler defensively checks connectivity before hitting Supabase, surfacing `OFFLINE_READ_ONLY_MESSAGE` (`"You're offline — reconnect to make changes."`) instead of raw `Failed to fetch`:
   - `Groups`: create-group form disabled; Personal tab navigates if cached, otherwise shows a clear offline message.
   - `GroupView`: `NewBillForm` disabled, inline bill rename / swipe-to-delete / bill delete / bulk-delete disabled, network-backed Share & Export CSV guarded with an offline message.
   - `BillView`: bill title / date / note / paid-by / multi-payer / category / default split-with / item edits / item `BuyerPicker` / `AddItemForm` / `ScanReceiptButton` / sample items / remove item disabled offline.
   - `SettleUp`: "Mark paid" disabled.
   - `History`: swipe-to-undo payment disabled.
   - `RecordPayment`: form disabled with offline notice.
   - `AccountStats`: "Mark settled" button disabled.
   - `Settings`: profile display name & avatar save, leave group, budget amount edits disabled. Local device preferences (theme, currency, layout, scan settings) and **Sign out** stay usable offline.
   - `GroupSettings`: rename group, member/guest/category/subscription mutations, and Danger Zone actions disabled.
   - Write-only flows (`ImportBills`, `ImportBankStatement`, `CategorizeBills`, `JoinGroup`, `ClaimGuest`): show offline notice and disable submit actions.

## Edge cases

- **No `indexedDB` in environment (e.g. jsdom / private mode):** `offlineDb` degrades cleanly to no-ops; `isOnline` and write guards still work without throwing.
- **Corrupt or empty IndexedDB store:** treated as cache miss, never throws uncaught errors.
- **Two accounts on the same browser:** user A's IndexedDB entries are never returned for user B, and signing out wipes the store completely.
- **Expired JWT on cold offline open:** `AuthProvider` falls back to the saved offline session record only when offline / retryable fetch failure AND the user has not signed out; reconnecting triggers `supabase.auth.getSession()` to refresh or sign out if revoked.
- **Going offline mid-session:** `OfflineBanner` appears immediately with the last-updated timestamp from the online session's writes; edit controls disable immediately; returning online hides the banner and refreshes data.
- **Opening an unvisited bill offline:** shows a clear offline-unavailable state with a back link to the group rather than a raw fetch error or blank screen.
- **Wide desktop split view (`GroupSplit`) & `page-wide` stats pages:** `<OfflineBanner />` aligns to `--frame-width` (`560px` / `1000px` / `1200px`) and does not shrink or distort the full-height flex split layout.

## Public surface (what tests may call)

- `src/lib/offlineDb.js`:
  - `OFFLINE_DB_NAME` (`'spesa-offline'`), `OFFLINE_STORE_NAME` (`'snapshots'`)
  - `setActiveOfflineUser(userId)` / `getActiveOfflineUser()`
  - `writeOfflineSnapshot(userId, namespace, key, value, updatedAt?) → Promise<void>`
  - `readOfflineSnapshot(userId, namespace, key) → Promise<{ value, updatedAt } | null>`
  - `readAllOfflineSnapshots(userId) → Promise<Array<{ namespace, key, value, updatedAt }>>`
  - `getOfflineLastUpdated(userId) → Promise<number | null>`
  - `deleteOfflineDataForUser(userId) → Promise<void>`
  - `clearAllOfflineData() → Promise<void>`
  - `saveOfflineSession(user) → Promise<void>` / `readOfflineSession() → Promise<{ id, email } | null>` / `clearOfflineSession() → Promise<void>`
  - `subscribeOfflineLastUpdated(listener) → unsubscribe`
  - `getCachedOfflineLastUpdated() → number | null`
- `src/lib/offlineHydration.js`:
  - `hydrateOfflineCachesForUser(userId) → Promise<{ count: number, lastUpdated: number | null, displayName: string | null }>` (`count` is total snapshots hydrated for `userId`; switching from a different active user clears in-memory LRU caches and `personalGroupCache` first)
  - `formatLastUpdated(timestampMs, nowMs?) → string`
- `src/lib/onlineStatus.js`:
  - `OFFLINE_READ_ONLY_MESSAGE` (`"You're offline — reconnect to make changes."`)
  - `isNavigatorOnline() → boolean`
  - `isNetworkAuthError(error) → boolean`
  - `useOnlineStatus() → { isOnline: boolean, lastUpdated: number | null }`
- `src/components/OfflineBanner.jsx`:
  - Default export `<OfflineBanner />` — renders `role="status"` banner when `!isOnline`, `null` when online.
- `src/lib/billViewCache.js`:
  - `billViewCache` (`createLruCache(20, 'spesa-cache-bill-view')`)
- `src/lib/groupHistoryCache.js`:
  - `groupHistoryCache` (`createLruCache(5, 'spesa-cache-group-history')`)
- `src/lib/signOut.js`:
  - `signOutAndClearCaches() → Promise<void>` — clears personal group cache, all LRU caches, and all IndexedDB offline data before signing out; falls back to `{ scope: 'local' }` when offline or on a network error, and rethrows non-network sign-out errors after clearing local data.

## Out of scope

- Creating, editing, or queuing bills/payments offline and syncing later (offline drafts).
- Background Sync API or custom Service Worker API response caching for Supabase endpoints.
- Encrypting IndexedDB with a separate passphrase (keyed by `user.id` + wiped on sign-out per `#77`).

## Done when

- Behaviour B1–B5 and edge cases covered by unit & component tests; `npm run check` (`oxlint --deny-warnings`, `vitest run --reporter=dot`, `vite build`, design-system check) passes with 0 errors and 0 warnings.
- `WHATS_NEW` in `src/lib/appVersion.js` updated with this branch's user-visible summary.
- `README.md` updated with an Offline mode note.
- Any CSS/component additions mirrored in `docs/design-system/` (`StatusMessage` card, preview, `bundle.css`, brand book) and contrast verified in both light & dark themes.
