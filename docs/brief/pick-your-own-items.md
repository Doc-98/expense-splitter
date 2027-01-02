# Picking your own items

**Branch:** claude/motion-and-polish · **Implements:** Claude · **Black-box tests and security review:** Antigravity, before it's merged
**Areas:** database (tables, functions, **the first ones callable without a login**), frontend, push · **Claimed shared files:** `src/App.jsx`, `supabase/schema.sql`, `WHATS_NEW`, `docs/design-system/`

## Goal
Whoever adds a receipt has to know, or ask, who had what. Now everybody picks their own items, on their own phone or passed around on one, at a restaurant table or at home after the supermarket. Somebody without an account scans a QR code and picks too.

## Decisions already made
Owner, 2027-01-01 and 2027-01-02, from mock-ups:
- It works both ways: everyone picks their own, or one person hands items out by tapping faces.
- The receipt stays still. A tapped line gets your face, and the item flies into a basket folded at the bottom.
- A QR code or link opens the page. A signed-in device already knows who's picking; any other asks who you are, among those who haven't picked.
- Without a login you can also pick as somebody with an account: after a warning, they're told, and they can change it.
- Everybody has to be in the group: a guest can be added while setting up.
- What nobody picked is shared by everyone, and flagged until somebody confirms it.
- After finishing it's clear that it's saved, who's still missing, and how to get back to the group.

Chosen by Claude, open to change: people can be left out of a bill while setting up; the ticks start like last time; discounts start as "for everyone"; who had what can't be changed from the bill's own page while picking is on; the two notifications follow the "New bills" switch.

## Words
- **Picking**: one bill's round of it. It has **people** (chosen at the start) and **items**.
- An item is **for everyone** (nobody has to pick it), **open** (to be picked) or **decided** (by hand, and left as it is).
- **Counted**: a whole quantity from 2 to 999. Picked piece by piece. Everything else (also 0.75 kg) is picked as one thing, and shared equally by whoever picks it.
- **Left**: what's still nobody's: the whole item, or a counted one's remaining pieces.
- **Phase**: `picking` while the link is on and somebody isn't done; `checking` when nobody is waited for (all done, or the link is off) and something is left; `settled` otherwise. Settled is for good.

## Behaviour
### Starting
1. On the page of an itemized bill (2 items or more) in a shared group with 2 or more people still in it: the button "Let everyone pick theirs". Not in the Personal space, not for one amount, not offline.
2. It opens a drawer, "Is everybody here?": everyone who shares something on the bill is in, the group's other people can be tapped in, and anyone can be tapped out (never below 2). "Add a guest" adds one to the group and to the bill on the spot.
3. "What's for everyone anyway?": a tick per item. Ticked at first: whatever was for everyone the last time the group picked an item with that name, and items that cost nothing or less. "Ticked like last time." is only said when that ticked something.
4. "Show the QR code" starts it (at least one item has to be left to pick), and shows the code, "Copy link", "Share link" and everybody's status: not yet, picking, done. "Pick mine" goes on to your own.
5. What some people already had is kept: an item shared by only some of those on the bill starts as picked by them. One shared by everybody who was on it is still to be picked, also by somebody who's only added now.
6. While it isn't settled, the bill page has "2 of 6 have picked" in the same place. It opens the code again, where a guest can still be added and the link turned off.

### Picking (`/groups/:groupId/bills/:billId/pick`, and `/pick/:link`)
7. The people on top (signed in): tap one to pick for them. A tick means done. Yours first.
8. Every open item is a line. Tapping it makes it yours, tapping again takes it out. The line gets your face and says what it costs you ("€1.60 of €3.20" when it isn't all yours) and who you share it with.
9. Two people on one item split it equally.
10. A counted item ("×6") is picked piece by piece with − and +, and "The rest". "4 of 6 left"; "all taken" when there's none for you.
11. Two people after the last piece: the first gets it, the other's page shows that it's gone. Never more pieces than there are.
12. Items for everyone are one line at the end: "4 things for everyone: milk, eggs… €3.12 each."
13. The basket: whose it is, how many things, "saved" or "saving…", and the total with their part of what's for everyone. Opened, each item with its price, who it's shared with and a way out of it.
14. Every tap is saved at once. One that can't be saved is taken back, and the page says so.
15. "That's all I had" ("None of it was mine" with nothing picked) marks you as done, and opens "Your part is saved": the total, everybody's status, "Waiting for 3 more people", **"Back to" the group**, "Change my picks", "Pick for others". When it was somebody else's part and yours isn't done: "Now pick yours".
16. Picking something again after being done means not being done any more.
17. Others' picks show up by themselves: at once when signed in, within a few seconds by link.

### Without a login (`/pick/:link`)
18. "Who are you?" lists only people who aren't done and whom nobody is picking as yet, guest or account, and says who has already picked. A guest is still listed if all they have is what a member tapped for them, and so is anybody whose items were picked by an earlier link.
19. Somebody with an account: "Marta has an account. You can pick without signing in. Marta gets a notification about it and can change what you picked." with "Go on as Marta" and "Sign in instead". After signing in you're back on the bill.
20. Only the phone that chose a name can change that name's picks by link, also later on. If another phone chooses it before anything is picked, the first one is asked again who it is.
21. "Not you?" asks again. Anything picked there as that person is taken out first, after asking. What they had before comes back, as far as it's still there: what a member tapped for them, or what was picked with an earlier code.
22. Done: "All done, Franco", what Franco owes and to whom, that the page can be closed, who's missing, "Change my picks".
23. Once settled, that phone sees Franco's final part and nothing else of the bill. Any other sees that the link has stopped working.
24. A signed-in device of the group goes on to the bill's own pick page. A signed-in person who isn't in the group is asked like anyone else.

### What nobody picked
25. It's shared equally by all the people of that bill until somebody confirms. Nobody's balance leaves it out.
26. In `checking` the bill page has a card: "Nobody picked these 3", each with its price and everyone's part for now. Of a counted item, only what's left: "Beer, 2 of 6" ("Beer ×6" when that's all of them).
27. "For everyone", or "Somebody had it" and their faces. Several at once: "All 3 were for everyone". Then "Everything is settled".
28. If somebody picked without signing in as a person with an account, the bill says "Marta's items were picked without signing in." until Marta picks, or says it's right.

### Around it
29. On the group page the bill's row says "2 of 6 have picked" ("all have picked" when nobody is missing) and has "Pick yours", "Finish yours", "Waiting for 3" or "3 to check". Until all have picked it opens the pick page; then the bill.
30. Under the group's balance, on Settle up and on Record a payment: "Esselunga isn't finished yet, so this can still change."
31. While it isn't settled, the bill page doesn't change who had what (names, prices and quantities can still be corrected), and it can't become one amount. A new item can be picked like the others, and is everybody's until then. A changed quantity or a removed item changes what's left, and can settle it. When it can't be told whether people are picking, who had what stays locked, with "Try again".
32. Notifications, both only for accounts, with the "New bills" switch and the group's mute: "Everybody has picked" to all the bill's people except whoever finished last, and "Somebody picked as you without signing in". Without details by default, like the others. Neither goes out when it's no longer true by then (somebody went on picking, or Marta has picked or said it's right). Somebody hears the second one once per picking, and after their quiet hours.
33. Somebody who leaves the group isn't waited for any more. A guest on a bill that isn't settled can't be deleted for good.

## What the link can do
**The rule: whoever has the link sees that one bill, and can change only who had what for one person whom nobody is picking as.**

| | |
|---|---|
| Shown | the bill's name, currency, who paid, items with price and quantity, the names and pictures of that bill's people, who picked what, who's done |
| Never shown | the group's name or other bills, balances, emails, account ids, notes, categories, the invite code, claim links |
| Can change | one free person's picks and "done", nothing else: no names, prices, people or "for everyone", and nothing in `checking` about other people's leftovers |
| Stops | when settled, when turned off, 7 days after it was started. A new start makes a new link |

- The link holds a random UUID. So does the key a phone gets for the name it chose; the key never leaves that phone's storage except to the functions, and no function or table hands it out.
- Signed out, no table can be read, and only the five functions that take a link can be called.
- An unknown, expired or turned-off link all answer the same: `null`. One of a settled bill answers `{ settled: true }` to a phone without a key, which the page shows the same way.
- A person's id, an item's id or a key from another bill is refused.

## Contract
Everything returns the picking as it is now, or `null` when there is none. Functions for the group need an active member of the bill's group, and otherwise fail.

- `start_picking(target_bill_id, person_ids uuid[], everyone_item_ids uuid[])`. Again on a bill that isn't settled: a new link, and the picks stay. Phones that were picking by the old link choose their name again.
- `get_picking(target_bill_id)`, `add_to_picking(target_bill_id, person_id)`, `stop_picking(target_bill_id)`
- `set_pick(target_bill_id, target_item_id, person_id, units int)`: `units` is how many they have now, not a change; 0 takes it out; more than is left gives what's left.
- `set_picking_done(target_bill_id, person_id, is_done bool)`: `false` also means "picking".
- `settle_left(target_bill_id, item_ids uuid[], person_ids uuid[] default null)`: `null` is for everyone. Only in `checking`.
- `get_usual_for_everyone(target_group_id)` → `[{ name, printed_name, everyone }]`, latest first. `get_unfinished_bills(target_group_id)` → `[{ id, title }]`.
- By link, also signed out: `open_pick_link(link_token, picker_key default null)`, `claim_pick_link(link_token, person_id)`, `pick_by_link(link_token, picker_key, target_item_id, units)`, `finish_by_link(link_token, picker_key, is_done)`, `leave_pick_link(link_token, picker_key)`.
- The picking: `{ phase, live, bill: { title, currency, total, payers: [{ id, name }] }, people: [{ id, name, avatar, account, active, status: 'none'|'picking'|'done', unsigned, free }], items: [{ id, name, price, quantity, state: 'everyone'|'open'|'decided', picks: { person: units }, shares: { person: shares } }] }`, and for members also `link` and `expires_at`. By link: `{ member: { group_id, bill_id } | null, me, picking }`, plus `key` from `claim_pick_link`, and `{ settled: true, title, currency, payers, name, part }` at the end (all but `settled` only with the right key). With a key that's no longer valid `me` is `null` and nothing changes.
- `get_group_bills()` has `picking: { phase, people, done, waiting, left, me: 'none'|'some'|'done'|null }` on a bill that has one and isn't settled.
- `item_shares` is always complete: picks and leftovers are written into it in the same transaction, so balances, stats and recaps need to know nothing about picking. For a counted item with `n` people, `k` pieces of yours and `l` left, your shares are `k·n + l`.
- `src/lib/picking.js`: plain functions for the lines, parts and sentences, from the picking above.

## For the security review
- Anything reachable signed out beyond the five functions, or more in their answers than the table above.
- Picking for two people from one phone, over somebody's picks, after settling, for another bill's item or person.
- Two phones at once: the last piece, the same name, finishing while another picks.
- Money: shares add up to the item in every state, also after quantity changes, people who leave, and a second start.

## Test data
**Never real names, bills or amounts: this repository is public.**
