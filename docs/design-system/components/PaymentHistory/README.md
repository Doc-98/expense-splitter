# PaymentHistory

Every payment in a group, in one of two looks, picked per device.

- **By month** (the default): a row of 46px faces that scrolls when there are many ("All" first; the chosen one filled and full size, the others at 0.9), then **You received** and **You paid** with a bar of the two in `accent` and `slice`, then a card per month with its own sums. A 60px row has the two faces with an arrow, "Luca paid you", the date and the amount.
- **Till roll**: one `ReceiptSlip` in `mono`, a 44px line per payment, each month's sums under a rule and the overall ones at the end.
- **Amounts:** what you got has a + in `accent-dark`, what you gave a - in `ink`; payments between others have no sign, in `ink-soft`. Colour never says it alone.
- **A tap** opens a payment in place: who recorded it and when, and **Undo** (`accent-dark`, 44px). One is open at a time. Undo asks first, in a `BottomSheet` that names the payment. A payment that was a bill (`MoneyBills`) has that bill's name after its date, says who turned it, and has **Turn back into a bill** on a line of its own instead: nothing is lost, so it doesn't ask.
- **Motion:** tapping a face folds the other rows away (0.32s) while the sums roll. An undone payment folds shut; on the till roll it's struck through and stamped **Undone** in `negative` first. It stops counting at once: the row leaving is only a picture.
- "Show earlier payments" adds whole months, about 20 payments at a time. The sums always count them all.
- Consumer provides: the payments, the people, and what undoing does.
