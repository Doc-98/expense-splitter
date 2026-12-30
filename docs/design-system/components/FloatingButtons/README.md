# FloatingButtons

The round buttons in the bottom right corner, one green and one grey: they start a bill where bills are listed (the groups page and every group page), and edit one on its own page. In a group the green + is **New bill**; the grey camera above it is **Scan a receipt**.

- `fab`: 60px circle, `accent` with a 28px plus in `on-accent`. `fab-small`: 48px circle, `surface` with a `border-strong` outline and an `ink-soft` camera. 12px apart, both with `shadow-floating`. Pressed: `scale(0.95)`.
- Fixed bottom right on `z-sticky`, 16px from the side and 20px from the bottom (plus the safe area). On a window wider than the page column they move in beside it; from 1024px they sit 24px from the corner of the screen itself, on every page. They rise with the install banner.
- `has-words`: from 1024px, while no bill is open, both become pills with an icon and words: **New bill** 52px, the receipt one 44px in `ink`, right-aligned. Beside an open bill they go back to round, so they never cover its prices.
- **On the groups page the + asks what to create** (`fab-menu`): it turns into a × (0.34s), the camera steps aside, and two 60px pills come up out of it, **New group** and **New bill**, each with a line saying what it's for and an `accent-light` icon. The page behind goes under a `bg` veil at 86%. The ×, Escape or a tap on the veil close it.
- **On a bill the green button is a pencil** (`bill-tools`). Editing, it moves up and becomes the + that adds an item, the camera slides out from behind it, and a bar comes in under them with the number of items and **Done**. A new bill split by item has the same + and camera above its save button.
- **The + opens into the new bill page**: a green circle grows from the button until it is the page, and closes back into it.
- With a mouse or trackpad the grey button is **Upload a receipt**, an upload arrow opening a file picker, instead of the camera. A file that can't be a receipt gets a `status-error` above the buttons for 8 seconds.
- **On a phone they get out of the way**: scrolling down sends them below the screen (0.34s), and they're back after 24px the other way, and at the top and the very end of the page. The pencil on a bill does the same; once editing, its buttons stay. The keyboard always finds them, and brings them back.
- The page under them ends with 160px of room, so the last row scrolls clear of both.
- They go away while a bill or the new bill page covers the list, which have their own. No other page gets a floating button: these are the app's most frequent actions.
- Mostly icon only, so each always has an `aria-label` naming the action. The camera is disabled offline.
- Consumer provides: the two labels, icons and handlers. The camera must open in the tap itself, or phones block it.
