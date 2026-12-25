# ReceiptScan

The new bill page's receipt section: add a photo or file, choose what reads it, and keep the picture in view while checking the items.

- Empty: a dashed `border-strong` frame with one line and three `accent-light` buttons, Camera, Gallery and File. With a photo they shrink to one 44px row.
- Empty, on a computer (`receipt-drop`): the same frame with an icon circle, one line, one **Choose a file** button and the kinds of file it takes. While a file is held over it, it is `accent-light` with a 2px dashed `accent` outline and says what dropping does.
- `drop-zone`: the same look over the whole right side of a group with no bill open, where a drop starts a bill, and over a receipt already added (`receipt-swap`), where one file replaces it and several are added. An unreadable file gets a `status-error`, never a silent refusal.
- `photo-big`: the photo across the column, 300px tall (170px once read, 360px beside the items on a wide page), `border` and `radius`, with a round 44px expand button. Tapping it opens the photo full screen on a near-black ground in both themes, tap again to zoom.
- `receipt-strip`: with two receipts or more, a row of 64px pictures (`strip-item`), each with its number below and a round cross to remove it, and a dashed "Add" tile at the end. The cross looks 22px but can be tapped over 44px. On a phone the row scrolls sideways when they don't fit; in the narrow receipt column on a computer it wraps.
- "What are they?": the `svc-list` rows again, "A bill for each" (chosen to begin with) or "One bill".
- With a bill for each, the strip sits under the page header: the current picture has a 3px `accent` outline and says "Now", saved ones have an `accent` tick and their total, others their number, "Skipped" or "Not read". The save bar has "Skip" beside "Save and next".
- `photo-row`: a 40px picture, "Photo 2" and "View photo", above that photo's items on one bill, and on a saved bill opened from the strip (`is-growing`: there it becomes the big photo beside the items when there's room).
- `queue-list`: the end of the line, "All done": one row per receipt, saved ones open their bill, skipped ones offer "Add it now".
- `svc-list`: one row per service, a real radio group. Name, one `text-xs` line, and "Used last time" on the last one. The chosen row is `accent-light` with a tick, so it never relies on colour alone. Services that can read this receipt now come first; one that isn't set up offers "Set up" instead of a radio.
- `scan-line`: "Reading the receipt with…" with Stop and a 6px `accent` bar, then a tick with "6 items found" and Scan again. One photo of several that failed is a `scan-bad` line in `negative` with the reason and its own "Try again". A failure of all is a `status-error` above the same list, headed "Try again with".
- `found-so-far`: while it reads, a `receipt-tape` of its own under the amount or the items, with each item as soon as it's found: name, quantity badge, dotted line and price, without a frame, as there is nothing to press yet, and "Total so far" rolling up under them. A band of `accent` light (`scan-beam`) sweeps the receipt for as long as it's read. The count is beside the bar ("7 items so far"). Once the scan is done the real item rows take its place; Stop takes it away. New rows fade in, except with reduced motion.
- Items that don't add up to the total printed on the receipt: a `status-error` under the bill's total with both amounts in `mono`. With several photos it starts with "Photo 2:". It goes once they add up, and never blocks saving.
- `save-bar`: sticks to the bottom with the page's one `btn-primary`; a line above it says what is still missing while it is disabled.
- Consumer provides: the photo, the services and their state, and all handlers.
