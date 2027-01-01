# Bringing bills in from Splitwise

**Branch:** claude/motion-and-polish · **Implements:** Claude · **Black-box tests and review:** Antigravity
**Areas:** frontend / lib, one migration (two tables, two functions) · **Claimed shared files:** `WHATS_NEW`, `supabase/schema.sql`, `docs/design-system/`

Written after the build, from the owner's decisions and the approved mock-up.

## Goal
Bringing in a Splitwise export was a table of names, one question at a time and thousands of separate requests that could stop halfway. Now the file becomes one receipt, one button adds all of it, and it can be taken back.

## Decisions already made
Owner, 2026-12-31: the "One receipt" version of the mock-up.

Chosen by Claude while building, open to change: taking an import back also takes what was changed on it since; what looks added by hand already is left out unless it's turned on; other currencies than the group's stay behind; guests who come along are taken back too, unless they're on something else by then.

## Behaviour
### Choosing the file (`/groups/:groupId/import`)
1. Title "Bring in from Splitwise", heading "Your history can come along", button "Choose the file" (the file input is labelled "Splitwise file"). Offline, the button is disabled and an `alert` says so.
2. A file that isn't an export, has no bills, or is all in another currency says so in an `alert` and nothing else changes. The last one: "Everything in this file is in EUR, and this group counts in GBP."
3. A good one shows how many entries it has, then the receipt.
4. If the group's latest import still has something in it, whoever brought it in or the group's admin sees "You brought in 412 bills and 23 payments on …" ("Somebody" if it wasn't you) with "Take them back", which asks first.

### Reading it (`parseSplitwiseCsv(text, currency)`)
5. The columns are `Date,Description,Category,Cost,Currency`, then a person each. A person's number is a net balance: positive is owed. The last row, "Total balance", isn't an entry.
6. One person owed: they paid, each negative is that person's share, and what's left of the cost is the payer's own.
7. Category `Payment` with one positive and one negative is a payment. **The positive one is who paid it.** With a cost that isn't what they're owed it's a bill. Example: `Bob paid Alice,Payment,10` with Alice -10, Bob 10 is Bob giving Alice 10.
8. More than one person owed, or nobody: not clear who paid (point 13).
9. Rows in another currency are counted per currency and left out. A row without a readable date or amount is listed as unread, with why (“Rent” has no date that can be read.). So is one whose numbers don't add up: what some are owed isn't what the others owe, or is more than the cost, give or take a cent each. 30 February isn't a date. A file that is all in another currency still counts what stays behind.

### The receipt
10. "Bills", "Payments", what stays behind ("Already here, left alone", "In USD, left out"), then lines that open drawers: "7 people", "To look at", "Maybe here twice", "Couldn't be read", "Balances". All but the people and "Balances" are there only when they have something to say. "Balances" stays without a "Total balance" row, saying there's nothing to compare with.
11. **Who's who:** a name goes to who had it on entries already here, then the member it fits: the same name (case, accents and emojis don't count), the same first name ("Luca B." is "Luca" or "Luca Bianchi", not "Luca Rossi"), or a short form ("Ale" is "Alessandro"). Only when one member fits one name. Anybody else is a new guest. Tapping a name changes it; choosing somebody another name had swaps the two. Members who left can be chosen.
12. **Already here:** a line brought in before is recognised and left alone, also from imports older than this change. A line turned from a bill into a payment since, or the other way, is still that line. With nothing new the button is "Back to {group}" and there is no "Balances" line.
13. **To look at:** the button is "Look at the 3" ("Look at that bill" for one) until each has an answer. Several owed: "Who paid?", with everybody who's owed already chosen, and what each put in. Nobody owed: "Whose was it?", nobody chosen, one person only. Each can be left out. An answer that puts the balances off says "With this, the balances won't match Splitwise."
14. **Maybe here twice:** added by hand, at most seven days apart. A bill has the same total (a cent either way), the same payer if it has one, and a word of three letters or more in common in the title; a bill the file has no payer for can match too. A payment has the same two people and the same amount, a cent either way. A bill that was only money handed over (point 20) can match a payment. Left out; a switch adds it all the same.
15. **Balances:** compared to the cent with "Total balance", counting the whole file whatever is already here. Off: who, by how much, and what may explain it, with "Look again" for a bill you answered differently. The button is "Add them anyway". A file without that row has nothing to compare with.

### Adding, and taking back
16. All or nothing. Then "They're in", "See the group", "Sort by category" and "Take it all back" (which doesn't ask: it was just added).
17. Refused by the database: "Nothing was added: …" and why. When some of it is here already (somebody else brought it in meanwhile), the page reads the group again, keeps the answers given, and says "Somebody has just brought some of these in. Here's what's left." No answer: "No answer came back, so they may be in or not. Try again: nothing goes in twice." Trying again sends the same request, and adds nothing the first one added.
18. Nobody gets a notification per bill.
19. Taken back: the bills, payments and guests are gone and "Taken back. {group} is as it was before." shows.

### Money, not spending
20. Added 2026-12-31. A bill with a name like "Debt", "Loan" or "Prestito", paid by one and owed whole by one other, is listed under "Money, not spending". The button is "Look at the 3" until the drawer has been opened. In it, a switch per name, all off; on, those come in as payments from who paid to who owed. No balance changes. Rules: `docs/brief/payments-among-your-bills.md`.

### Categories
21. Added 2026-12-31. The "Categories" line says how many of the bills "come in sorted" ("121 of 123 come in sorted", "All come in sorted", "Comes in sorted" for a single bill, "None come in sorted yet"), with a bar in their colours. It isn't there when the file has no categories, or only "General".
22. A category goes to the group's own with the same name, or to the one it's most likely called here ("Dining out" is "Eating out", "Bus/train" is "Transport", "Home - Other" is "Household"). None is ever made up. Without a likely one ("Food and drink - Other") its bills come in without a category.
23. In the drawer: a row for each of the file's categories, first the ones without one here, then the most bills. Its button ("Choose", or the category's name) unfolds the group's categories. Picking one folds them away; picking the one it has takes it away again. No row changes place while the drawer is open.
24. **"General" is not a category**: it's what Splitwise writes when nobody chose. So is an empty one. "2 bills have none on Splitwise. You can sort those by name afterwards." Only a group with a category called "General" gets it as a row.
25. Once they're in, "Sort by category" is there only if some have none: "Sort the other 27" when others do.

## Contract
- `supabase.rpc('add_import', { target_group_id, new_import_id, guests: [{ id, name }], new_bills: [{ id, key, title, note, at, category_id, paid_by, payers, shares }], new_payments: [{ id, key, from_member, to_member, amount, at }] })`. A bill has either `paid_by` or `payers`; `payers` and `shares` are `[{ member_id, amount }]`, in units (`22.5`), not cents. `category_id` may be null or missing; one that isn't the group's own is left out, without an error.
- `supabase.rpc('undo_import', { target_import_id })`.
- `src/lib/imports.js` holds every call, so a test of the page only has to mock it, `fetchAllGroupMembers` (`src/lib/members.js`, `[{ id, userId, name, avatarIcon, active }]`) and `fetchCategories` (`src/lib/categories.js`, `[{ id, name, color }]`):
  - `fetchImportGroup(groupId)` → `{ name, currency_code, admin_id }` (`admin_id` is a member's id)
  - `fetchWhatsHere(groupId)` → `{ byKey: Map, bills: [{ title, note, at, payer, total }], payments: [{ from, to, amount, at }] }`, member ids and cents; `byKey` leads from an entry's key to one of those bills or payments
  - `fetchLastImport(groupId)` → `{ id, createdBy, at, bills, payments }` or `null`; `createdBy` is an account's id (`userId`), not a member's
  - `addImport(request)` (the arguments of `add_import` above), `undoImport(importId, groupId)` → nothing, or they throw. An error from the database has a `code`.
- `parseSplitwiseCsv(text, currency)` → `{ people, entries: [{ key, kind: 'bill' | 'payment' | 'unclear', day, title, category, cost, net, payer, shares | receiver }], totals | null, elsewhere: { USD: 1 }, unread: ['why, in words'], problem | null }`, in cents. `net` and `totals` have only who isn't at zero. An entry's `key` has no names in it, on purpose: somebody renamed in Splitwise doesn't make everything new.
- `src/lib/splitwisePlan.js`, plain functions: `alreadyHere(entries, here)` → a Map from key to what's here, `maybeTwice(entries, ids, here, found)` → `[{ entry, bill | payment }]`, `whoIsWho(people, members, found, entries)` → `{ name: member id | null }`.
- `src/lib/splitwiseCategories.js`: `sortIntoCategories(entries, categories, picks)` → `{ rows: [{ key, name, bills, category | null }], sorted, without, categoryOf(entry) }`. `picks` is `{ [key]: category id | null }`, where a row's `key` is its name in lower case. `entries` are only the bills that come in, no payments; a row's `bills` is a number; `categoryOf` gives the category itself; `without` counts bills with no category on Splitwise, not those whose category has no match here.
- Database errors: 'Group not found', 'There is nothing to add', 'Some of these are already here', 'Everyone on a bill must belong to this group', 'A bill has to be paid and shared in full', 'Import not found', 'Only whoever brought these in, or the group's admin, can take them back'.
- Movements are skipped with reduced motion; the count takes 1.15 s and the stamp and roll 1.2 s otherwise.

## For the cross-review
- `supabase/migrations/20261231100000_import_all_at_once.sql`. Both functions are `security definer`: who can call them, for which group, and with ids that belong to another group.
- `undo_import` deletes. Can it ever reach something the import didn't add, or a guest somebody has claimed?
- The same request twice, two people with the same file at once, and a bill deleted between adding and taking back.
- The maths: shares that don't add up to the cost, cents, payments the wrong way round.
- Matching old imports by note, title, day and amount: can it take two different bills for the same one?

## Test data
**Never a real export, or names and amounts from one: this repository is public.** Make up the rows, as in `src/lib/splitwiseImport.test.js`.

## Checked already
Every database check on a fresh database and on an upgrade of what's live (606 each). A made-up file of 135 entries through the whole page at 320, 390 and 1194 px, light and dark, with less motion, offline, and with the answer lost after everything was added. A real export of about 1,100 rows on a throwaway database: 0.4 s to add, 0.15 s to take back, every balance equal to Splitwise's.

## Not checked yet
A real phone, and the whole thing against the live server.
