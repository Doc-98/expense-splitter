# MoneyBills

Money handed over that was written down as a bill, and the way to make it a payment. Nobody's balance changes, and it always says so.

- **All together**: a card with what counts as spending by mistake (`mono`, `text-5xl`, rolling as switches change), then a `set-card` for the ones that surely are and one for those only you can tell.
- **A row per name**, 62px: a chevron, the name at 600, how many bills and how much, and a switch. Unfolded, its bills are on `surface-tint`, 54px each: two 26px faces with an arrow, "You to Marta", the date, the amount in `mono`, and a switch of their own.
- **Some on**: the name's switch is halfway, half `accent` and half `border-strong`, and the line says how many.
- **On one bill**: a `border-strong` card under the items that asks in a sentence, with "No, a real bill" and "Yes, a payment" side by side (one above the other when narrow). While editing it's one quieter button.
- **Turned**: two faces, a dashed road and what it comes to. "Turn them back into bills" is right there.
- **Motion**: rows slide out to the right one after the other (0.5s, 0.07s apart), then a coin hops across (1s) and the face that gets it answers. A single bill shrinks to a line (0.5s) and opens as a payment in `PaymentHistory`. With reduced motion it's simply done.
- Consumer provides: the bills, the people, and what turning does.
