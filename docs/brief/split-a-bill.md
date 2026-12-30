# How to split a bill: a new bill page, a bill that turns into its own form, and a + that asks

**Branch:** claude/motion-and-polish · **Implements:** Claude · **Black-box tests and review:** Antigravity
**Areas:** frontend / lib, no migration · **Claimed shared files:** `src/styles/tokens.css`, `WHATS_NEW`, `docs/design-system/`
**After #116:** points 29 (live changes), 30 and 31, with the migration `20261229050000_items_set_aside.sql`, and refunds written "-€8.00"

Covers everything on the branch since #115 (`b5afe5c`). Written after the build, from the owner's decisions and the approved mock-ups.
It replaces `new-bill-page.md` where the two differ, and points 1 and 7 of "A bill" in `stats-and-bills.md` and
`moving-between-pages.md`: a bill now opens as a line, not by growing.

## Goal
A bill is either one amount shared equally or a list of items with their own people. Until now the page offered both at
once. Now it asks, shows only what the answer needs, and a saved bill looks and works the same way as a new one.

## Decisions already made
Owner, 2026-12-28 and 2026-12-29:
- A new bill asks "How do you want to split it?". Only one way to enter the amount is on the page at a time, and changing one's mind loses nothing.
- After switching to items, the end of the list says how far they are from the total typed before.
- The bill's name is at the top, labelled as what the list will show.
- Category, payer, date and note are four tiles that open a drawer. Category and date turn like a wheel; the date also has a calendar.
- "Who paid?" shows everyone's circle with the name under it: one tap picks and closes.
- "Add another" keeps the people and the category of the item before.
- The bill page shows its items on a receipt. A pencil where the + usually is turns the page into its own form.
- The main page's + turns into a × and offers "New group" and "New bill". The text box for a new group is gone.
- A new bill grows out of the green +. A saved one opens as a line its receipt hangs from.

- 2026-12-29, after the tests: no days ahead of today, on the wheel or in the calendar.
- 2026-12-29, after #116: a saved bill keeps its items too when it becomes one amount, so there's nothing to warn about.

Chosen by Claude while building, open to change: the wheel goes back 60 days; a new bill needs an amount and at least
one person sharing it; removing somebody from "Split the total" on a saved bill is saved at once, like every other change there; the setting for the size of the
avatars and the link "Try sample items" are gone, since what they belonged to is.

## Behaviour
### The main page's +
1. The + is named "Create" and, open, "Close" (`aria-expanded`). It shows "New group" and "New bill". The ×, Escape and a tap outside
   close it.
2. "New group" opens a drawer with the field "Group name" and "Create group", disabled while the name is blank. A failure
   is shown in the drawer, which stays open with the name. Offline, "New group" is disabled and says "Needs a connection".
3. "New bill" opens the new bill page, which asks "Which group?" first. In a group the + goes straight to a new bill of that group.

### A new bill
4. The page has the group, the field "Bill name, as shown in the list", the question with "Split the total" and "Split by item", and the
   group "Details" with four buttons: "Category …", "Paid by …", "Date …", "Note …". Neither card is chosen to begin with.
5. Choosing one replaces the cards with a switch of the same two. The Personal space has nobody to split with: there the switch says
   "One amount" and "List the items", and there are no people and no "Paid by".
6. **Split the total:** the field "Amount", and everyone in the group as a button, all sharing it. A tap takes a person out or brings
   them back. Over four people, one button does it for all: "Leave everyone out", or "Bring everyone in" when somebody is out.
   Above the amount: "Split in two", "Split three ways", "Split 5 ways", "All yours", "All for Marta", "Nobody shares it yet".
7. **Split by item:** "Add an item" and "Scan a receipt". The amount is the sum of the items. A tap on a person takes them off every
   item, or puts them on every one.
8. A person's button is named "You, €16.00, paid", "Luca, not sharing it", or, while there's no amount, "Luca, shares it".
9. **Switching:** from the total to items, the amount typed is what the items should add up to:
   - "The items should add up to the €48.00 you typed." with none yet
   - "€20.30 of the €48.00 you typed is still to add."
   - "Adds up to the €48.00 you typed."
   - "€2.00 more than the €48.00 you typed."

   Back to the total, the items are kept aside and the amount becomes their sum. With no items, or items that come to nothing, it stays as typed. It's a reminder, not a
   condition: the bill can be saved without adding up, for the sum of its items.
10. Changing the group resets payer, people, category, and each item's own category and people.
11. **What stops saving** is said beside the button, one at a time and in this order: 'Choose a group to save this bill.' · 'Loading the
    group…' · 'You can save once the receipt is read.' · 'Choose how to split it.' · 'Add an item, or scan the receipt.' · "That amount isn't a
    number." · 'Type how much it was.' · 'Choose who shares it.' · "What each one paid doesn't add up to the total." · 'Give the bill a name to
    save it.' · and, offline, the two of point 13.
12. **What's saved:** one amount is a bill with exactly one item, named like the bill, shared by whoever is in. Items keep their own
    people and category. One payer goes in `paid_by`; several go in `bill_payers`, with `paid_by` null. Who paid nothing isn't a payer.
13. **Offline** one amount with one payer is saved to send later. Otherwise: "You're offline. A bill with separate items can be saved once
    you're back." and "You're offline. A bill several people paid can be saved once you're back."
14. Closing the page with something filled in asks "Discard this bill?".

### The drawers
15. A choice counts once the drawer closes, with Done, Escape or a tap outside. The focus goes back to the tile.
16. **Category:** a list to turn, with "No category" first.
17. **Date:** "Today", "Yesterday", then "Sat 26 Dec", from today back to 60 days ago; a chosen day further back is included with those between. "Open calendar"
    shows months from Monday to Sunday, up to this one; days after today are disabled. A bill already dated ahead keeps its day, the only one ahead that's offered.
18. **"Who paid?":** one tap picks a person and closes. "More than one person paid" keeps it open: a tap adds or removes a person, never the last one.
    Each has a field "What Marta paid". Whoever has no typed amount shares the rest equally. "Done" is disabled until it adds up and every amount typed is a number, and closing another way before that
    changes nothing. "Only one person paid" goes back to one.
19. Under it, once more than one person may have paid (nothing before that): 'Tap everyone who paid.' with one person so far, "That amount isn't a number.", 'Split equally between them, once the bill has a total.' with no total, 'Adds up to
    €48.00.', '€28.00 still to share out.', '€2.00 too much.'.
20. The tile says "You", "You and Marta", or "3 people".

### An item
21. The same drawer for a new item ("New item") and for one already listed ("Edit item"): "Item", "Price", "Quantity" with "One fewer" and "One more",
    the category, and who shares it, with "Everyone" and "Just me". The price is for one; the item costs price × quantity.
22. It can be added once it has a name, a valid price, a quantity above zero, and somebody sharing it.
23. "Add another" adds it and empties name, price and quantity, keeping people and category.
24. For an item already listed only what changed is saved. Three for €1.00 stay €1.00 as long as price and quantity aren't touched. Uneven
    shares (from an import) stay uneven as long as the people aren't changed.
25. On the receipt, the line under an item says who shares it only when it isn't everyone: "nobody yet", "You", "You, Marta", "all but Sam", "3 people".

### A saved bill
26. It shows its name, "Household · You paid · 23 Dec", the total, your side ("You lent €10.67", "You borrowed €3.33", "Even", "You are not involved"),
    everyone who shares or paid with their part, the note, and the items. A bill of one amount says "One amount, no items." instead of a list.
27. A tap on a person shows their part: "Marta's part, of €27.70", and their items at what they pay ("of €1.29"). Several people add up: "Together, of …". A second tap
    takes a person off again. Nothing is changed or saved.
28. What nobody shares is said: "€4.00 isn't shared by anyone yet.".
29. **"Edit the bill"** turns the page into its form: the name can be typed over ("Bill name"), everyone active in the group is there to be tapped in or out, and the switch
    and the four tiles appear. Done, or leaving, goes back. Every change is saved at once, and put back with a message when that fails. What somebody else changed meanwhile shows after it.
    While the bill is open, being edited or not, what others change on it shows by itself: name, category, date, note, who paid and items.
30. Going from several items to "Split the total" doesn't ask: they become one amount shared equally by whoever had something, and are set aside with their prices,
    categories and people. The page says "One amount. Its 2 items are kept aside.", and while editing "One amount, 2 items kept aside". "Split by item" brings them back
    as they were, for anybody in the group, on any device and at any later time. If the amount was changed meanwhile, the end of the list says how far they are from it.
    An item added meanwhile brings them back too, and joins them. A failure changes nothing, with a message. A category deleted meanwhile is left out.
    What's set aside counts nowhere, and a guest who is on it can't be deleted for good.
31. A receipt scanned onto a bill of one amount asks "Use the receipt instead of €48.00?": "Use the receipt" replaces the amount (or, when that fails,
    leaves the bill as it was), "Keep both" adds the items to it. It also asks after switching to "Split by item", while the amount is still all there is.
    With items set aside, "Use the receipt" removes those too, and "Keep both" brings them back beside the receipt's; the question says so.
32. When what several people paid no longer adds up to the total, the page says so, with "Fix it", which opens "Who paid?".
33. Offline a bill can only be looked at. One never opened on this device shows only the message about it.
34. Opening another bill never keeps anything of the one before: editing, the people being looked at, an open drawer.

### Movements
35. A tap on a bill's row opens it as a line, and going back closes it into the row. A tap on the + grows the new bill's page, and closing it reverses that. As before: only a
    plain tap moves, and with reduced motion the page just changes.

## Edge cases (three people: you, Marta, Luca, unless said otherwise)
- €10.00 shared by three, paid by you: each part shows €3.33; you lent €6.67.
- €10.00 paid by all three with nothing typed: €3.34, €3.33, €3.33.
- €48.00 paid by three, you typed 30: €30, €9, €9. Two people, you typed 50: the other pays €0 and it's '€2.00 too much.'
- Two payers and one typed the whole €48.00: saved as one payer.
- Amounts take sums ("10+5" is 15), and a refund is a negative amount: -€10.00 paid by two is -€5.00 each. The minus goes before the symbol wherever an amount is shown; what rounds to zero has none.
  A box to type an amount in has the symbol in front of it, so a refund there is "€" and then "-5.00". Parts of a refund are rounded one by one, like any others.
- Two items, €10.00 shared by three and €4.00 by nobody, paid by you: parts €3.33 each, you lent €10.67, €4.00 not shared.
- Somebody who left the group stays on a bill they're part of, and isn't offered on a new one.
- A payer who no longer shares the bill is still shown, with "paid".

## Public surface (what tests may call)
An amount choice is `{ ids, typed }`: who paid, in the group's order, and the amounts typed as text, by id.
- `src/lib/payerSplit.js`: `onePayer(id)`, `choiceFromPayers([{ member_id, amount }])`, `payerAmounts(choice, total) → { id: amount }`, `payerGap(choice, total)`
  (positive: still to share out; negative: too much, also for a refund; 0 with one payer or no total), `payersAreValid(choice)`, `payerHint(choice, total, format)`,
  `payerNames(ids, nameOf)`, `payersToSave(choice, total) → { paidBy, payers: [{ member_id, amount }] }`.
- Database (as the signed-in user; each is all or nothing, returns nothing, and does nothing when somebody else already did it):
  - `set_items_aside(target_bill_id uuid, buyer_ids uuid[])`: two or more items become one, named like the bill, for their sum, shared equally by `buyer_ids` (only
    people of that group). They stay on it in `items.set_aside`, a list of the items' own fields plus `shares: [{ member_id, shares }]`.
  - `bring_items_back(target_item_id uuid)`: the items set aside on that item take its place, with new ids.
  - `delete_guest_permanently` refuses a guest who is only on an item set aside.
- `src/lib/currency.js`: `formatMoney(amount, code)`.
- `src/lib/splitWords.js`: `countItems(n)`, `splitLine(ids, nameOf, myId)`, `totalReminder(typed, listed, hasItems, format)` (`typed` and `listed` are numbers; null when `typed` is 0),
  `sharersNote(ids, everyone, nameOf)` ('' for everyone), `sharersLine(ids, everyone, nameOf, myId)`, `facesPerRow(n)`.
- `src/lib/dayWords.js`, days as `'YYYY-MM-DD'` in local time: `today()`, `addDays(day, n)`, `shortDay(day)` ("23 Dec", with the year when it isn't this one), `dayName(day)`,
  `wheelDays(chosen, back = 60)` oldest first, `monthGrid(year, month)` (month from 0; 42 places from a Monday, null outside the month).
- `src/lib/newBill.js`: `makeItem(fields)`, `itemsTotal(items)`, `saveNewBill(supabase, bill, { retry }) → { error }`: when a step fails, what was written is removed again.
- `src/lib/billParts.js`: `computeBillParts({ bill, billPayers, items, members, myParticipantId }) → { people: [{ id, isYou, share, paid, net, items }], unassigned }`.
- `src/lib/useBillItemActions.js` writes a saved bill's items; `supabase.rpc('set_bill_payers', { target_bill_id, single_paid_by, payers })` its payers.
- **Components** (default exports of `src/components/`; `members` are `{ id, name, active, avatarIcon }`, `nameOf` is `(id) => string`):
  - `BillTiles`: `members`, `nameOf`, `categories` (`{ id, name, color }`), `categoryId`, `onCategory(id | null)`, `payers` (a choice, or null for no tile), `total`,
    `onPayers(choice)`, `date`, `onDate(day)`, `note`, `onNote(text)`, `loading`, `disabled`.
  - `PayerDrawer`: `members`, `nameOf`, `choice`, `total`, `onChange(choice)`, `onClose()`.
  - `ItemSheet`: `item` (null for a new one, else with `item_shares: [{ member_id, shares }]`), `people`, `startWith` (ids), `myId`, `nameOf`, `categories`, `billCategoryId`,
    `onSave(changes)`, `onRemove()`, `onClose()`. `changes` has the item's own fields (`name`, `unit_price`, `quantity`, `total_price`, `category_id`) and `buyerIds`.
  - `CreateMenu`: `open`, `setOpen`, `onNewGroup`, `onNewBill`. `NewGroupSheet`: `onCreated()`, `onClose()`; it calls `supabase.rpc('create_group', { name, currency_code })`.
- **Pages:** `src/pages/NewBill.jsx`, `BillView.jsx`, `Groups.jsx` (default exports). Their `.test.jsx` files and `BillTiles.test.jsx` hold the mocks they need: reuse the set-up,
  but don't read the test cases.
- jsdom has no layout, scrolling or View Transitions. The wheel is a `listbox` with `option`s: click one, or use the arrow keys, Home and End. Drawers close after a short
  animation unless `matchMedia('(prefers-reduced-motion: reduce)')` matches.

## For the cross-review
Most worth the time: money and lost input. `src/pages/NewBill.jsx` (switching, what's saved), `src/pages/BillView.jsx` and `src/lib/useBillItemActions.js` (every change is saved at
once: quick changes one after another, one that fails, items replaced by one amount and back), `src/lib/payerSplit.js`, and `src/lib/pageGrowth.js` for the two new movements.

## Out of scope
- How it looks and moves: colours, timings, curves.
- Real gestures on a phone, and a scan with a real service: these need trying by hand.
- Reading several receipts at once, except that it still works (`receipt-scanning.md`).

## Done when
- Behaviour and edge cases covered by tests; `npm run check` green.
- `WHATS_NEW`, README, guide and design system updated.
