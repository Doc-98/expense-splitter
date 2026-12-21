# DraftBillSheet

A centered `.modal-panel` dialog for editing, retrying, or discarding an unsynced offline bill draft, opened from a pending/failed draft row in `GroupView` or from `SyncQueueSheet`.

- Displays the failure reason in `.status-error` when the draft failed, with quick recovery actions (`.draft-sheet-quick-actions`: **Save as Uncategorized & retry** for `category_missing`, plus **Retry**).
- Uses `.stacked-form` fields for title, optional amount, payer, category, date, note, and `BuyerPicker` ("Split with"). Deleted categories or deleted guests are cleared on load so saving repairs the draft.
- Footer (`.draft-sheet-actions`) separates destructive **Discard** (`btn-danger`, confirmed through `ConfirmSheet`) on the left from **Cancel** (`btn-secondary`) and **Save draft** (`btn-primary`) on the right, all with 44px minimum height.
- Inputs and actions pause with a `.status-offline` explanation while the draft is actively syncing or after an earlier send attempt hit a transient failure (to avoid silently dropping edits if the server already committed).
