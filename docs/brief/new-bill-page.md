# New bill page and floating buttons

**Branch:** claude/bill-creation-floating-buttons-80257d (merged, #106); points 13–17: claude/new-bill-on-computer · **Implements:** Claude · **Black-box tests:** Antigravity (optional)
**Areas:** frontend / lib, no migration · **Claimed shared files:** `src/App.jsx`, `src/pages/GroupView.jsx`, `src/pages/GroupSplit.jsx`, `src/styles.css`, `WHATS_NEW`, `docs/design-system/`

## Goal
Add a bill from anywhere with one tap. Two floating buttons open a new page that creates the whole bill in one go:
group, receipt photo, scan service, name, amount or items, details. It replaces the group page's inline "New bill" row.

## Decisions already made
Owner, 2026-12-23 (logged on issue #77). Mockups: https://claude.ai/artifact/X1VuiWx4ow4oorctJzFyUq
- Buttons stacked, camera above the plus (not side by side).
- Scanning is one page, with the photo staying on it (not three steps).
- The bill is created only on Save. Cancelling leaves nothing behind.
- The "New bill" row goes, and adding a bill offline moves to the new page.
- A scan fills in items only. The bill's name and date are left to the user for now.
- The photo is not kept after saving.

## Behaviour
1. The main page and every group page (Personal included) show a green 60px "New bill" button and, above it, a grey
   48px "Scan a receipt" button, bottom right. Not on bills, settings or stats.
2. "New bill" opens `/bills/new` from the main page and `/groups/:groupId/bills/new` from a group, where Group is
   already filled in and can still be changed.
3. "Scan a receipt" opens the camera (a file picker on a computer), then the same page with the photo. Backing out of
   the camera opens the page without a photo, where Camera, Gallery and File are offered.
4. Group opens a sheet, "Which group?": the user's groups with "Last used" marked, then Personal ("Just you").
   From the main page nothing is preselected.
5. With a photo the page shows it, a full-screen view, and "Read it with": every scan service. The one used last is
   preselected; one that isn't set up offers "Set up", and coming back from there finds the page as it was. Services
   that can't read the chosen kind of file are disabled and say so.
6. "Scan with …" reads the receipt while the rest can be filled in; it can be stopped. Items then appear and can be
   edited, removed and added to. "Scan again" replaces only the scanned items. A failed scan keeps the photo and offers
   the services again. "Type it in instead" skips scanning.
7. Choosing a service for a scan does not change the service chosen in Scan settings (bank import and automatic
   categories use that one).
8. Without items there is one Amount field. It takes sums like `12+3,50`. Blank or 0 saves a bill with no items.
9. Details: Paid by (default: you), Split with (default: everyone active), Category (default: the one the group's latest bill
   of the same name has), Date (default: today), Note.
   Personal has no Paid by or Split with. Each item can have its own split and category.
10. Save needs a group and a name. It opens the saved bill, and Back from there goes past the new bill page.
    (On phones it now lands on the group's list instead: see `motion-and-polish.md`.)
11. Closing the page with something filled in asks "Discard this bill?" first. Leaving any other way (phone Back, another bill in the list) keeps it in memory: opening the page again at the same address shows it as it was, with "Start over".
12. From 1024px, inside a group, the page opens beside the bill list.

### On a computer (added 2026-12-23)
Mockups: https://claude.ai/artifact/4vzemGdCPWszJEuE6LatYX
13. From 1024px the two buttons sit bottom right of the screen, on the main page too. They show words ("Upload a
    receipt", "New bill") until a bill is open, then only icons, so they don't cover its prices.
14. With a mouse or trackpad, the camera button is "Upload a receipt" and opens a file picker; closing the picker
    changes nothing. The new bill page has one "Choose a file" button instead of Camera, Gallery and File.
15. Dropping a file anywhere on the right side while it says "No bill open" opens the new bill page, in that group, with
    the file in it. Dropping one on the new bill page's receipt area adds it there, or replaces the receipt already
    added (not while it's being read). Both turn green while a file is over.
16. A file that isn't a photo, PDF, text or web page (an SVG or a folder counts as wrong), dropped or chosen, gets a
    message naming it and changes nothing; several dropped at once get "Drop one receipt at a time." Dropping is off
    without a connection and on touch devices. A file dropped anywhere else does nothing: the browser must not open it.
17. A receipt added from the corner button or by dropping joins a bill left unfinished at the same address (point 11):
    what was typed stays, with "Start over". This one applies on phones too.

"Computer" here means `(hover: hover) and (pointer: fine)`, whatever the width; the words and the "No bill open" side
need `(min-width: 1024px)`. A touch tablet from 1024px has the words but keeps "Scan a receipt" and the camera.
Without `matchMedia` (as in the tests by default) the page acts like a phone, so tests have to mock it.

## Edge cases
- Saving fails partway: nothing half-made stays, what was typed stays, and Save can be pressed again without
  creating a second bill. A double tap creates one bill.
- Changing the group resets payer, split and categories, since they belong to the old group.
- Everyone taken off the split: a warning, as on the bill page; saving is still allowed.
- Offline: no scanning; only groups saved on the device can be chosen; one amount can be saved as a draft (with
  payer, split, category, date and note); a bill with separate items has to wait for the connection.

## Public surface (what tests may call)
- `src/lib/newBill.js`: `saveNewBill(supabase, bill, { retry }) → { error }`, `itemsFromScan(parsed, categories)`,
  `editItem(item, field, value)`, `itemsTotal(items)`.
- `src/lib/receipt-parsing`: `parseReceipt(base64, mediaType, onProgress, categoryNames, strategyId)`,
  `listScanServices(mediaType) → [{ id, name, description, badge, ready, problem }]`. `ready` means set up on this
  device, whatever the file; `problem` says why it can't read this kind of file, or null. The page disables a service
  unless it's ready with no problem. Text files: Gemini and Claude only. PDFs: those two and Free OCR.
- `src/lib/fileDrop.js`: `useFileDrop({ onFile, onProblem, disabled }) → { over, dropProps }` (`onProblem` gets a
  message, or null for a good file), `useIgnoreStrayDrops()`.
- `src/lib/receiptFile.js`: `receiptFileProblem(file) → string | null`, `guessMediaType(file)`.
- Labels on a computer: "Upload a receipt", "Choose a file", "Choose another file", file input "Receipt file",
  "Drop it to start a new bill" with "In <group>", "Drop it to add the receipt".
- Labels: "New bill", "Scan a receipt", "Group", "Bill name", "Amount", "Read it with", "Save bill", "Cancel".

## Out of scope
- Reading the shop name or date from the receipt. Storing the photo. Several payers (still done on the saved bill).

## Done when
- Behaviour and edge cases covered by tests; `npm run check` green.
- `WHATS_NEW`, README, guide and design system updated.
