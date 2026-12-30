# RecordPayment

Who paid, who got it, and how much. One form in three looks, picked per device; all three say and save the same.

- **Face to face** (`is-faces`, the default): "Paid" and "Got it" over two 92px faces, you always the filled `accent` one, a dotted `accent` line between them and a 44px arrow on it that swaps the two. The name with its chevron opens the people in a `Drawer`. An empty side is a dashed `border-strong` circle with a "?".
- **Slip** (`is-slip`): a `ReceiptSlip` with the group and the date, "Luca paid you" in Fraunces 26px with the two names dotted underneath (they open the drawer), a 44px two-arrow button to its left that swaps them, the amount, and the sum in `mono`: what was owed, this payment, and what's left under a double rule.
- **Circle** (`is-circle`): everyone in a ring, you at the bottom, each with a name and a balance in `mono` (`negative` or `accent-dark`, "even" in `ink-soft`). Tap who paid, then who got it, or drag from one to the other. Debts are faint dotted lines; the payment is a stronger one, with an arrowhead. Up to 12 people; past that it's face to face.
- **The amount** is the big typed figure bills have (`split-total`); on the slip it shrinks to stay beside its label.
- **Under it** (`pay-note`), one 14px `ink-soft` line: what the one paying will still owe in total, with a check when that's nothing. `pay-pill` buttons (44px, `radius-pill`, `border-strong`) do the likely thing in one tap: **All of it €44.15**, or **Paying you back?** with a face, a name and the amount each.
- **The button** at the bottom says what it does: "Record €20.00".
- **Motion:** the faces come in from both sides and the line draws itself; the slip prints out of its slot (0.9s); the ring's people pop up one by one. Swapping sends the two past each other in an arc (0.52s). "All of it" lifts its amount into the big one, whose digits roll. Saved: the amount flies across as a coin, or along its line, or the slip is stamped **Paid**, for a second, then the `Ink`. None of it with reduced motion.
- Consumer provides: the people, who owes whom, and what to do with the payment.
