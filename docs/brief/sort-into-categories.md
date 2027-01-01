# Sorting bills into categories

**Branch:** claude/motion-and-polish · **Implements:** Claude · **Black-box tests and review:** Antigravity
**Areas:** frontend / lib, no migration of its own · **Claimed shared files:** `WHATS_NEW`, `docs/design-system/`

Written after the build, from the owner's decisions and the approved mock-up.

## Goal
Bills without a category (from Splitwise, or from before) were sorted in one long form of dropdowns. Now each name is a receipt, one tap stamps it, some of its bills can go elsewhere, and everything is checked before it's saved.

## Decisions already made
Owner, 2026-12-31 and 2027-01-01: one receipt at a time; Splitwise's own categories are used; nothing is saved without a last look; Undo is easy to find; you can go back and forth between names; bills with the same name can go to different categories; a long list unrolls over the categories; months and the like look like dividers, not like bills.

Chosen by Claude while building, open to change: other bills with the same name only answer for a new one if they all agree; choices not saved are kept until the app is closed; a guess from AI is never chosen by itself.

## Behaviour
### What's there (`/groups/:groupId/categorize`)
1. Every bill whose own category is empty, gathered by name. "Lidl", "LIDL" and " lidl " are one name.
2. A name's bills already have an answer if, in this order: all their items share a category; Splitwise had one that matches one of the group's ("General" is none); or every other bill of the group with that name has the same one. The rest are asked about.
3. Title "Sort into categories". With nothing to ask it starts at "Check and save" (point 15). With no such bills: "Every bill has a category". With no categories in the group: "No categories yet" and a link to add some.

### One receipt at a time
4. First the name with the most bills. The group "Names to sort" has a button per name, labelled "Amazon, 3 bills, no category yet" or "Amazon, 3 bills, Home"; the one in front has `aria-current`. A tap, or a swipe on the receipts, goes to another.
5. The categories are a group labelled "Amazon is". A tap stamps the whole receipt, and about a second later the next one without a category comes, if this one had none before. The same one again takes it off.
6. A `status` says what happened ("Amazon is in Home", "2 of Amazon are in Health", "Amazon has no category again"), with "Undo", one step at a time, back to the start.
7. The button below: "Leave them all without one", "Go on, 2 without one" or "Check and save".

### Only some of a name's bills
8. "Look at the 3 bills and pick some" (only with more than one) turns the receipt into a list. Each bill is a button with its day, who paid and for whom, and the amount; `aria-pressed` says if it's ticked. "Back to the whole receipt", or the page's own arrow, goes back and clears the ticks.
9. With some ticked, a category takes only those: they get a receipt of their own. What ends up with the same name and category is one receipt again. No bill is ever on two, or lost.
10. A list of more than 4 has "Unroll all 12". One of more than 10 is unrolled at once. Unrolled, the strip and the categories are away (`inert`, still in the page), and "Date", "Amount" and "Who paid" put it in order.
11. Each month, span of amounts or payer has a button, "All of December 2026, 12 bills", that ticks all of it or none (`aria-pressed` is `mixed` for some).
12. "Roll it back up", or "Choose where these 11 go" with some ticked: then only the ticked ones are listed.

### Asking AI
13. "Ask AI" on a receipt without a category opens a drawer: an optional field for what it should know, and "Ask". **Only the names still without a category, the group's categories and that field are sent**: no amounts, dates or people. Without an AI service it leads to where to set one up.
14. An answer is only marked ("AI's guess: Home", and on the button); a person still taps. "AI couldn't tell" when it looked and couldn't (`null`). Without a guess, "Ask AI" stays, and if no name got an answer, the drawer says what went wrong.

### Check and save
15. Title "Check and save": how many of how many are sorted, "Nothing is saved yet.", "What you chose", "Without a category", and "Sorted already" by category with the reason ("As your other Lidl bills", "Was Furniture on Splitwise").
16. Every name opens a drawer with its bills and the categories. With none ticked the whole name moves, otherwise only those. Its own category tapped again leaves the whole name without one.
17. "Save 6 bills" sets each bill's category, **only where there's still none**. A bill somebody else sorted meanwhile keeps theirs, the page says how many, and it isn't to sort any more.
18. Then "6 bills sorted", how many are left without one, "See the stats" and "Take it back". Taking back clears only what was saved here, and only where it's still that category. The page is then as it was, with what was changed between two tries.
19. If part of it fails, an `alert` says how many went through; those leave the list, and the rest can be saved again. If a category was deleted meanwhile (the group's categories are read again after a failure), it also says which, and its bills are asked about again.
20. Leaving the page and coming back goes on with what was chosen, until the app is closed or somebody signs out. Offline nothing can be chosen or saved, and an `alert` says so.

## Contract
- `src/lib/turnedBills.js`: `fetchBillsAndPeople(groupId)` → `{ bills, members }`, bills as `get_group_bills()` gives them, members as `{ id, userId, name, active }`. `src/lib/categories.js`: `fetchCategories(groupId)` → `[{ id, name, color }]`.
- `src/lib/sortedBills.js`: `saveCategories(groupId, byCategory)` and `clearCategories(groupId, byCategory)`, where `byCategory` is a Map from a category's id to bill ids → `{ done: Map, failed: Set, error }`: `done` from a category's id to bill ids, `failed` bill ids. They don't throw, and change only that group's bills.
- `src/lib/billCategorization`: `classifyTitles(names, categoryNames, onProgress, hint)` → a Map from a name to a category's name or `null`; `resolveClassifyStrategy()` → `null` without a service.
- `src/lib/billCategorization/receipts.js`, plain functions: `toReceipts(bills, categories, chosen)`, `moveBills(receipts, id, billIds, category)` → `{ receipts, moved, id }`, `billsByCategory(receipts)`, `inParts(bills, order, words)`.
- With reduced motion everything is there at once, except that the next receipt still comes about a second after the tap.

## For the cross-review
- Can a bill get a category nobody saw on "Check and save", or lose one that was there before?
- Undo, the back arrow, drawers and swipes in any order: does the receipt in front always match what would be saved?
- What's sent to the AI service.
- With it, the two small migrations of the batch: `20261231210000` and `20261231220000`.

## Test data
**Never a real export, or names and amounts from one: this repository is public.**

## Checked already
The unit tests, and the page played through in a browser against a demo server with up to 94 bills and 12 categories: 320, 390, 834 and 1194 px, dark at 390, with less motion, with saves and take-backs that fail halfway.

## Not checked yet
A real phone, a real AI service, and saving against the live server.
