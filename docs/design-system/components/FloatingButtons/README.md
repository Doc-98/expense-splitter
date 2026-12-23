# FloatingButtons

The two round buttons that start a bill from anywhere bills are listed: the groups page and every group page. The green + is **New bill**; the grey camera above it is **Scan a receipt**.

- `fab`: 60px circle, `accent` with a 28px plus in `on-accent`. `fab-small`: 48px circle, `surface` with a `border-strong` outline and an `ink-soft` camera. 12px apart, both with `shadow-floating`. Pressed: `scale(0.95)`.
- Fixed bottom right on `z-sticky`, 16px from the side and 20px from the bottom (plus the safe area). On a window wider than the page column they move in beside it; from 1024px they sit 24px from the corner of the screen itself, on every page. They rise with the install banner.
- `has-words`: from 1024px, while no bill is open, both become pills with an icon and words: **New bill** 52px, the receipt one 44px in `ink`, right-aligned. Beside an open bill they go back to round, so they never cover its prices.
- With a mouse or trackpad the grey button is **Upload a receipt**, an upload arrow opening a file picker, instead of the camera. A file that can't be a receipt gets a `status-error` above the buttons for 8 seconds.
- The page under them ends with 160px of room, so the last row scrolls clear of both.
- They go away while a bill or the new bill page covers the list. Nothing else gets a floating button: these two are the app's most frequent action.
- Mostly icon only, so each always has an `aria-label` naming the action. The camera is disabled offline.
- Consumer provides: the two labels, icons and handlers. The camera must open in the tap itself, or phones block it.
