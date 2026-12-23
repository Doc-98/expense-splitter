# BillParts

"Everyone's part": a stub hanging off a bill's receipt (dashed `border` top edge, `radius` bottom corners) that says what each person's share comes to. Folded until tapped; the folded row shows the name, up to five overlapping 26px avatars, and a chevron.

- **One row per person**, you first: name left (16px/500), their share centred over the seesaw's middle (12px `ink-soft` label, 18px/600 `mono`), and "lent" (`accent-dark`) or "borrowed" (`negative`) with its amount (600) at the right end. What they paid sits under the bar, 13px `ink-soft`.
- **The seesaw** is a 10px `accent-light` track with an `ink-soft` marker in the middle: the bar runs right in `accent` for lent, left in `negative` for borrowed, in proportion to the largest difference on the bill. It's decorative: the words and amount above always say the same. No bar when someone is even.
- **Tap a person** to list the items behind their share, "split by N" (or "split unevenly") and their part of each, one person open at a time. Everyone starts closed. Someone who only paid has nothing to list, so their row isn't a button.
- **It adds up**, give or take a little rounding: items nobody splits show as "Not assigned to anyone" in `warn`, then the total.
- Only on bills with two items or more, never in the Personal space.
- Consumer provides: the bill with its payers and items, the members, and which of them is you.
