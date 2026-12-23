# StatusMessage

Inline feedback under a form or action: `.status-success` (`accent-dark` on `accent-light`), `.status-error` (`warn` on `warn-light`, with a 16px warning triangle before the text), and `.status-offline` (`ink` on `surface-tint`, `1px solid border-strong`, with a 16px `OfflineIcon` before the text), 14px/1.4, `space-sm`×`space-md` padding (plus 24px on the left for the icon on errors), `radius` corners.

- Say what happened and what to do next, in one or two plain sentences ("Couldn't read that receipt — try a sharper photo or add items by hand.").
- When it confirms something the person just saved, `.status-success` also gets `.status-confirmed`: a 16px `CheckIcon` that settles in (0.8 to full size with a fade, 0.22s; still under `prefers-reduced-motion`), and the facts worth double-checking ("Payment recorded. You paid Marco €12.50."). News that isn't a success, such as a bill someone else deleted, keeps the plain message without the tick.
- A 1px border in the message's own ink (`warn` / `accent` / `border-strong`) outlines each message; text is at least 7:1 on its fill in both themes.
- The error's triangle is what tells it apart from a debt: `warn` (rust) and `negative` (red) are too close to rely on hue. Never show an error without it, and never box a balance.
- `.status-offline` sits under the header when the app is offline or syncing queued drafts (`OfflineBanner`), showing the last-updated time, pending draft count with a "View drafts" trigger, or syncing progress without borrowing error red or success green. When any queued draft fails permanently, a persistent `.status-error` bar ("Review") opens the offline drafts queue.
