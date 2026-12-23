# ReceiptScan

The new bill page's receipt section: add a photo or file, choose what reads it, and keep the picture in view while checking the items.

- Empty: a dashed `border-strong` frame with one line and three `accent-light` buttons, Camera, Gallery and File. With a photo they shrink to one 44px row.
- Empty, on a computer (`receipt-drop`): the same frame with an icon circle, one line, one **Choose a file** button and the kinds of file it takes. While a file is held over it, it is `accent-light` with a 2px dashed `accent` outline and says what dropping does.
- `drop-zone`: the same look over the whole right side of a group with no bill open, where a drop starts a bill, and over a receipt already added (`receipt-swap`), where a drop replaces it. An unreadable file gets a `status-error`, never a silent refusal.
- `photo-big`: the photo across the column, 300px tall (170px once read, 360px beside the items on a wide page), `border` and `radius`, with a round 44px expand button. Tapping it opens the photo full screen on a near-black ground in both themes, tap again to zoom.
- `svc-list`: one row per service, a real radio group. Name, one `text-xs` line, and "Used last time" on the last one. The chosen row is `accent-light` with a tick, so it never relies on colour alone. Services that can read this receipt now come first; one that isn't set up offers "Set up" instead of a radio.
- `scan-line`: "Reading the receipt with…" with Stop and a 6px `accent` bar, then a tick with "6 items found" and Scan again. A failure is a `status-error` above the same list, headed "Try again with".
- `save-bar`: sticks to the bottom with the page's one `btn-primary`; a line above it says what is still missing while it is disabled.
- Consumer provides: the photo, the services and their state, and all handlers.
