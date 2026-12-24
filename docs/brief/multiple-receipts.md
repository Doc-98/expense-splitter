# Several receipts at once

**Branch:** claude/multiple-receipts · **Implements:** Claude · **Black-box tests and review:** Antigravity
**Areas:** frontend / lib, no migration · **Claimed shared files:** `src/pages/NewBill.jsx`, `src/pages/BillView.jsx`,
`src/pages/GroupSplit.jsx`, `WHATS_NEW`, `docs/design-system/`

## Goal
Add up to 10 receipts in one go on the new bill page, as one bill with all the items or as a bill for each.
Builds on `docs/brief/new-bill-page.md`; whatever isn't changed here stays as described there.

## Decisions already made
Owner, 2026-12-23 (logged on #77). Mockups: https://claude.ai/artifact/Pow1pNb9E57559ABSbdMRj (version A).
- Adding several files asks each time: one bill, or a bill for each.
- A bill for each is checked and saved one at a time on the new bill page, no separate wizard.
- The receipts show as small pictures at the top; one tap goes back to any of them, saved or not.
- Closing the app loses the receipts not reached yet. Fine for this version; nothing is stored on the device.

## Behaviour
### Adding them
1. Gallery, File, "Choose a file", "Upload a receipt" and dropping all take several files. The camera takes one at a
   time. With one receipt added, "Add another receipt" adds more; with several, "Add" at the end of the pictures does.
   Both also work after a scan into one bill: only the new ones are then read. Not while going through a bill for
   each: more join from the corner button (15). On a phone both open a sheet with Camera, Gallery and File; on a computer, the file picker.
2. Up to 10 at a time (with a bill for each: 10 not yet saved or skipped). Extra ones are left out, with a message saying so. On a computer, files that can't be receipts are
   left out with a message naming them (with three or more, the first two and how many others), and the good ones are still added.
3. With one receipt already there, choosing or dropping a single file replaces it, as before; several are added to it.
   With several there, a dropped file is added. While going through a bill for each, a dropped file replaces the
   photo of the receipt on screen. (This replaces "Drop one receipt at a time.")
4. With two or more, the page shows a small picture of each, with "Remove receipt N", and asks **What are they?**:
   "A bill for each" (already selected) or "One bill". The question goes once some receipts have been read into this
   bill. "Read them with" lists the services; one that can't read every file is disabled. The button is "Scan N receipts".

### One bill
5. The receipts are read one after another, with "Reading receipt 2 of 3 with …" and Stop. All items go in one list,
   under "Photo 1", "Photo 2"…, each heading opening its photo.
6. If one can't be read the others stay, and "Photo 3 couldn't be read" has its own "Try again". If none can, the page
   offers the services again. Reading a photo again replaces only that photo's items, never typed ones.

### A bill for each
7. The page shows one receipt at a time, with all of them as pictures at the top: the current one says "Now", saved ones
   have a tick and their total, skipped ones say "Skipped", ones that failed say "Not read".
8. The others are read in the background, one at a time, also while you're on a saved bill.
9. The save bar has "Skip" and "Save and next · €x" ("Save and finish" on the last one). Saving writes that bill at once
   and moves to the next receipt not saved or skipped, after this one first, then any left before it.
10. Group, payer and split carry over to receipts not opened yet. Name, date, category, note and items start fresh.
    What was typed before scanning goes with the first receipt.
11. Tapping an unsaved receipt opens it with whatever was already filled in on it. Tapping a skipped one brings it back.
    A half-typed item has to be added or cleared first.
12. Tapping a saved one opens its bill page, with the pictures, the receipt's photo and "Back to receipt N". Changes made
    there update its total on the picture.
13. After the last one the page says "All done" and lists the saved bills (tap to open; "Back to your receipts" returns) and the
    skipped ones with "Add it now". "Done" leaves.
14. Cancel asks "Stop here?" ("Stop" / "Keep going"): saved bills stay, the rest isn't added.
15. Going elsewhere keeps the receipts in memory. Opening the new bill page again at the same address brings them back,
    with "Start over" (asks as in 14). A receipt added from the corner button then joins the end of the line.

## Edge cases
- Saving fails: the receipt stays current with everything on it; Save again never makes a second bill.
- A save that finishes after leaving the page still marks that receipt saved. Coming back before then shows "Saving…",
  and that receipt can't be changed, saved again or skipped until it's done.
- After a failed save, a receipt can't be skipped while offline: part of it may be saved.
- Starting a bill for each while other receipts are still waiting at another address asks first; while one of
  those is being saved, it says to try again in a moment.
- Skipping a receipt while it's being read stops that, and the next one is read. Brought back, it's read again.
- Connection lost: waiting receipts are read once it's back. A receipt with one typed amount can still be saved as a
  draft (tick and total, but no page to open yet).
- Stop on a receipt still waiting or being read offers the services for that one; the rest carry on.
- Signing out clears everything.
- Adding files to a bill that already exists (its own scan buttons) still takes one at a time.

## Public surface (what tests may call)
- `src/lib/receiptFile.js`: `pickReceiptFiles(files, { room, check }) → { files, problem }`, `MAX_RECEIPTS` (10).
- `src/lib/fileDrop.js`: `useFileDrop({ onFiles, onProblem, disabled, room }) → { over, dropProps }`. `onFiles` gets
  `(goodFiles, problem)`; `onProblem` a message or null.
- `src/lib/receiptQueue.js`: `clearQueue()` (call it between tests).
- Labels: "What are they?", "A bill for each", "One bill", "Read them with", "Scan 3 receipts", "Add another receipt",
  "Add", "Remove receipt 2", "Skip", "Save and next · €8.40", "Save and finish · €8.40", "Back to receipt 3", "All done".
  Pictures are buttons named "Receipt 1, Groceries, saved, €17.53", "Receipt 3, now", "Receipt 4", "Receipt 5, skipped",
  "Receipt 5, not read".

## Out of scope
- Storing receipts on the device or on the bill. Spotting items photographed twice. Reading several at the same time.

## Done when
- Behaviour and edge cases covered by tests; `npm run check` green.
- `WHATS_NEW`, README, guide and design system updated.
