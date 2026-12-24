# Better receipt scanning, and readable item names

**Branch:** claude/receipt-scanning-audit-dd20ef · **Implements:** Claude · **Black-box tests and review:** Antigravity
**Areas:** frontend / lib / Supabase, one additive migration · **Claimed shared files:** `src/pages/NewBill.jsx`,
`src/pages/BillView.jsx`, `src/components/ItemRow.jsx`, `WHATS_NEW`, `supabase/schema.sql`, `docs/design-system/`

Written after the work was built, from what the owner asked for and chose. Where the app differs from this text, report
it: either one may be wrong.

## Goal
Scans that miss less, show what they find while they read, learn from the group, and give items names a person can read.
Builds on `docs/brief/new-bill-page.md` and `docs/brief/multiple-receipts.md`; what isn't changed here stays as there.

## Decisions already made (owner, 2026-12-23 and 24)
- A discount alone on its row (only a negative price) comes off the item above.
- Items appear while the scan is still going, and Stop really stops it.
- Scans learn categories from what the group did before.
- The text printed on the receipt is always kept. An AI may complete shortened words, but never translates and never adds
  a brand, flavour or size that isn't printed. When unsure it keeps the printed text.
- Suggested names are marked, and can be checked **both** one by one in the item's row and all together from a bar on top.
- Only names a person typed, kept or put back are remembered. An untouched suggestion is never learned.

## Behaviour
### Reading (Free OCR)
1. A row with only a negative price ("-0,50" or "0,50-") lowers the item just above it. A discount with a name ("SCONTO
   -0,50") stays an item of its own, negative. Alone after a subtotal it's off the whole receipt: an item "Discount".
2. A quantity row belongs to the item next to it: "LATTE" then "2 x 1,50 3,00" is one item, quantity 2, total 3.00.
3. The total printed for a line is kept: 3 for 1.00 is quantity 3, total 1.00, not 0.99.
4. Totals, taxes, payments and change aren't items, in English, Italian, German, French or Spanish. Products that merely
   contain such a word are (olives, "Carta forno", cashews). Service, cover, delivery and tip lines are kept.
5. The receipt's own total is read too, null when there is none.

### While it reads, and after
6. Items found so far are listed under "Found so far", to look at only. When the scan ends the real items replace them.
   Stop takes them away and adds nothing to the bill.
7. If the items don't add up to the printed total, the bill says "The items add up to €x, but the receipt says €y. Check
   for a missing or misread line, or tax added at the end." It goes once they do, and never blocks saving. With no
   printed total nothing is said.
8. HEIC photos can be scanned in any browser. An AI answer that was cut short gives an error, never a silent partial bill.

### Categories from before
9. An item the group had before, by name (capitals, accents and punctuation don't matter), gets the category it had most
   often in its last three times; the latest one if that's a draw.
10. That overrules an AI's category only if the item had it at least twice while its bill had a different one or none ("sure").
    Otherwise it only fills a blank, and only when the bill has no category of its own.
11. Never learned from: imported bills (note starting "Imported from "), and an item named like its bill.
12. AI services see at most 40 of these, as name and category only, taken from every category in turn. Names over 60
    characters aren't sent.

### Names
13. A scanned item's name is the first of: the group's own earlier name for that text; the AI's suggestion; the printed
    text in normal capitals ("LATTE INTERO 1L" is "Latte intero 1L"). Text that has any small letter stays as it is.
14. An AI's name is dropped, and the printed text used, when it has a number the receipt doesn't, or has it more often
    ("LATTE" can't become "Latte 2L"). One that only changes capitals, accents or punctuation isn't a suggestion: the item
    gets it unmarked, so "CAFFE" can be "Caffè".
15. The same printed text is recognised through capitals, accents, punctuation, and these mix-ups: 0/O, 1/I/L, 5/S, 8/B.
    Nothing else: "FR ROSSA" isn't "FR ROSSO".
16. The shop is the bill's name without its numbers ("Lidl 12/12" is Lidl). A name from the same shop goes before a later
    one from another shop. Without one, the latest from any shop is used.
17. Not remembered: text for a whole department or a discount ("REPARTO 1", "GASTRONOMIA", "SCONTO"), and text without
    letters.
18. On a bill not saved yet, the group's names follow the group and bill name chosen **now**, also after the scan. Change
    the group and the old group's names go; names a person decided on stay.
19. Names are remembered when the new bill is saved, and at once on a bill that exists. If saving a name fails, or the
    item is gone, nothing is learned. Keeping a name or using the printed one leaves an item somebody else renamed
    meanwhile alone, and learns nothing. A name typed by hand is saved over theirs, like every other field of an item.

### Checking them
20. A suggested name has a mark that a screen reader calls "Suggested name". The opened row shows "On the receipt" with the
    printed text, and **Use printed** and **Keep name**. Either one removes the mark. Typing a name does too.
21. When the name was decided but still differs from the receipt, the row shows the printed text and "Use the printed name".
    When both say the same, neither shows.
22. Above the items, "1 name suggested" / "3 names suggested" with **Check**, only while there are any. It opens the sheet
    "Check the names": each printed text and name with the same two buttons, plus **Use all printed** and **Keep all** when
    there's more than one (**Close** for a single one). Deciding on one leaves the others. The sheet closes after the last
    one, and on Escape or a tap outside, which decide nothing.
23. Saving with names still unchecked is fine: they stay marked on the saved bill, and can be checked there.
24. On a saved bill with one item, the item shows as a row, not as a plain amount, while its name is unchecked.

### Make names readable
25. After Free OCR, if an AI service is set up on this device, **Make names readable** shows above the items, with "Sends
    only the item names to Google Gemini." (or the service's name). It sends the printed names and nothing else: no photo,
    prices, shop or people. Without a service there's no button.
26. The answers show as suggestions, never as decided. An item renamed while waiting keeps its name. Items already asked
    about, already decided on, or named by the group aren't offered again on that page.
27. If the service fails its message shows, and the button can be tried again.

## Edge cases
- The group's earlier names or categories can't be read, or take over 4 seconds: the scan goes on without them.
- A row with a price but no text: it keeps the name the service gave, and has no printed text to go back to.
- A hand-typed item never has a mark or an "On the receipt" row.
- Several receipts on one bill, or a bill for each: names follow the bill they're on.
- Offline on a saved bill: the name buttons are disabled, like the rest of the row.

## Data
- `items.printed_name` text, null for typed items. `items.name_suggested` boolean, default false.
- `item_renames (group_id, printed_key, shop, name, updated_at)`, primary key `(group_id, printed_key, shop)`, shop `''`
  when the bill has no name. Members of the group read, add and change its rows. Nobody else sees them, signed out
  included, and there is no delete. Rows go with their group.
- The migration (`20261224090000_item_names.sql`) only adds, and running it twice does no harm. It is **not** on the live
  database yet: it applies when the branch merges.

## Public surface (what tests may call)
- `src/lib/receipt-parsing/lineParser.js`: `readReceiptLines(lines) → { items, total }`. A line is an array of words
  `{ text, x }`, left to right; an item is `{ name, unit_price, quantity, total_price }`.
- `src/lib/receiptTotal.js`: `receiptMismatches(receipts, items) → [{ id, items, receipt }]`, empty when all is well.
  `receipts`: `[{ id, total }]`; items: `{ total_price, receiptId }`.
- `src/lib/pastItemCategories.js`:
  - `pastCategories(rows, categories) → [{ name, category, sure }]`. Rows, latest first: `{ name, category_id, bills: {
    category_id, title, note } }`; categories: `{ id, name }`.
  - `withPastCategories(items, past)`: a sure one replaces `category`; another is added as `pastCategory` when there's none.
  - `categoryExamples(past) → [{ name, category }]`.
- `src/lib/itemNames.js`:
  - `tidyCapitals(text)`, `sameWords(a, b)`, `printedKey(text)` and `shopKey(title)` (compare results with each other, not
    with fixed text).
  - `usableSuggestion(name, printed) → name or null`.
  - `renamesFor(rows, title) → Map(printed_key → name)`; rows, latest first: `{ printed_key, shop, name }`.
  - `withReadableNames(items, renames)`: items `{ name, printed }` get `name`, `printed` and `suggested`.
  - `withGroupNames(items, renames)`: point 18, for items `{ name, printed_name, name_suggested, named }`; `named` means a
    person decided. An empty Map takes the group's names off again: items it renamed carry `asRead` (`{ name,
    name_suggested }`), the name without the group's.
  - `renameRows(groupId, title, items) → [{ group_id, printed_key, shop, name }]`, from items `{ printed_name, name }`.
- `src/lib/receipt-parsing/suggestNames.js`: `namingServiceName() → string or null`,
  `suggestNames(printedTexts) → Promise<(name or null)[]>`, in the same order. The service answers `{ "names": [{ "index",
  "name" }] }`. An empty list asks nobody.
- `src/lib/itemRenames.js`: `fetchRenameRows(groupId)`, `fetchRenames(groupId, title)`, `saveRenames(groupId, title, items)`.
  None of them ever rejects.
- `src/lib/receipt-parsing/index.js`: `parseReceipt(...)` resolves to `{ items, total }`; mock it to test the pages. Its items:
  `{ name, printed, suggested, quantity, unit_price, total_price, category }`. Its last argument has `onItems(items)`, called
  with all the items found so far.
- `src/components/ItemNames.jsx`: props `items` (`{ id, name, printed_name, name_suggested }`), `offer` (last scan was Free
  OCR), `onKeep(items)`, `onPrinted(items)`, `onSuggest([{ item, name }])`, `disabled`.
- Labels: "Suggested name", "On the receipt", "Use printed: POMOD. CILIEG.", "Keep name: Pomodori ciliegini", "Use the printed
  name", "Check", "Check the names", "Use all printed", "Keep all", "Close", "Make names readable", "Finding clearer names…",
  "Found so far", "Stop".

## Out of scope
- How well each service reads real receipts: compared later, on the owner's own receipts.
- Guessing names without an AI or an earlier rename. Translating. A page to manage remembered names.

## Done when
- Behaviour and edge cases covered by tests; `npm run check` green; `supabase/db-checks` pass.
- `WHATS_NEW`, README, guide and design system updated.
