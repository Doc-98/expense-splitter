# SyncQueueSheet

A wider centered modal (`.modal-panel.sync-queue-panel`, max 480px) opened from `OfflineBanner` ("View drafts" / "Review") to inspect every queued offline bill and payment draft.

- Header pairs the Fraunces `Offline drafts` heading with a 44px `Sync now` secondary button when online with a live session.
- Each queued item renders as a `.sync-queue-card` (`surface-tint`, dashed `border-strong` border while pending or syncing; solid `warn` border when `.is-failed`), showing title, group/type/date meta, `.mono` amount, and a `.draft-badge` carrying both an icon and text (`Pending sync`, `Syncing`, or `Needs attention`) — never colour or opacity alone.
- Failed drafts display their plain-English reason in `.status-error.sync-queue-error` and offer 44px action buttons: **Save as Uncategorized & retry** (`btn-primary`, for `category_missing`), **Edit** (for bills), **Retry** (works both online and offline), and **Discard** (confirmed through `ConfirmSheet`).
- Actions disable while an entry's status is `syncing` so edits or discards cannot race an in-flight RPC.
